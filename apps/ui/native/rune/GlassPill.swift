import AppKit

/// The material moves with the pill, including the toast's spring and exit. Keep the same
/// content view when accessibility settings change so the label and its animations survive.
final class GlassPill: NSView {
  let content = NSView()
  private var effect: NSView?
  private var requested = false
  private var dark = false
  var hasGlass: Bool { effect != nil }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    content.wantsLayer = true
    content.frame = bounds
    content.autoresizingMask = [.width, .height]
    addSubview(content)
  }

  required init?(coder: NSCoder) { nil }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  func configure(glass: Bool, dark: Bool) {
    requested = glass
    self.dark = dark
    updateMaterial()
  }

  func updateMaterial(
    reduceTransparency: Bool = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency,
    increaseContrast: Bool = NSWorkspace.shared.accessibilityDisplayShouldIncreaseContrast
  ) {
    guard #available(macOS 26.0, *) else { return }
    guard requested, !reduceTransparency, !increaseContrast else {
      if let glass = effect as? NSGlassEffectView {
        glass.contentView = nil
        glass.removeFromSuperview()
        effect = nil
        content.frame = bounds
        addSubview(content)
      }
      return
    }
    let glass = effect as? NSGlassEffectView ?? NSGlassEffectView(frame: bounds)
    glass.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
    if effect == nil {
      glass.style = .regular
      glass.autoresizingMask = [.width, .height]
      glass.cornerRadius = bounds.height / 2
      glass.contentView = content
      addSubview(glass)
      effect = glass
    }
  }

  override func setFrameSize(_ size: NSSize) {
    super.setFrameSize(size)
    if #available(macOS 26.0, *), let glass = effect as? NSGlassEffectView {
      glass.cornerRadius = size.height / 2
    }
  }
}

/// AppKit draws the entire surface. The transparent Metal canvas above it carries the
/// controls and can also draw outside the panel, for example when a submenu opens.
/// Empty frames remove the view, including when a surface switches to a different overlay.
final class PanelGlass {
  @available(macOS 26.0, *)
  private final class Backing: NSGlassEffectView {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func isAccessibilityElement() -> Bool { false }
  }

  static var enabled: Bool {
    guard #available(macOS 26.0, *) else { return false }
    let workspace = NSWorkspace.shared
    return !workspace.accessibilityDisplayShouldReduceTransparency
      && !workspace.accessibilityDisplayShouldIncreaseContrast
  }

  private var views: [UInt64: NSView] = [:]
  var visible: Bool { !views.isEmpty }

  func show(
    in parent: NSView, key: UInt64, frame: NSRect, radius: CGFloat, alpha: CGFloat, dark: Bool, shell: Bool
  ) {
    guard #available(macOS 26.0, *) else { return }
    guard !frame.isEmpty else {
      views.removeValue(forKey: key)?.removeFromSuperview()
      return
    }
    var box = frame
    if !parent.isFlipped { box.origin.y = parent.bounds.maxY - frame.maxY }
    let view = views[key]
    let glass = view as? Backing ?? Backing(frame: box)
    if view == nil {
      glass.style = .regular
      glass.wantsLayer = true
      // Each submenu goes above its parent, below the shared Metal canvas.
      let front = parent.subviews.last { $0 is Backing }
      parent.addSubview(glass, positioned: front == nil ? .below : .above, relativeTo: front)
      // Between the window's vibrancy (-1) and winit's Metal layer (0).
      if shell { glass.layer?.zPosition = -0.5 }
      views[key] = glass
    }
    if glass.frame != box { glass.frame = box }
    if glass.cornerRadius != radius { glass.cornerRadius = radius }
    if glass.alphaValue != alpha { glass.alphaValue = alpha }
    let name: NSAppearance.Name = dark ? .darkAqua : .aqua
    if glass.appearance?.name != name { glass.appearance = NSAppearance(named: name) }
  }
}
