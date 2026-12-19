import AppKit

/// Every engine supplies the inspected view and its frontend. The desktop owns their placement,
/// the divider and its remembered width, dismissal and focus restoration.
public final class InspectorSplit: NSSplitView, NSSplitViewDelegate {
  private static let widthKey = "BarkDevToolsWidth"
  private var preferred = CGFloat(UserDefaults.standard.double(forKey: widthKey))
  private var available: CGFloat { max(0, bounds.width - dividerThickness) }
  private var minimumPage: CGFloat { min(280, floor(available / 2)) }
  private var minimumTools: CGFloat { min(320, floor(available / 2)) }

  public let tools: InspectorPane
  private let originalMask: NSView.AutoresizingMask

  public init?(page: NSView, dismiss: @escaping () -> Void) {
    guard let parent = page.superview, !(parent is InspectorSplit) else { return nil }
    tools = InspectorPane(dismiss: dismiss)
    originalMask = page.autoresizingMask
    super.init(frame: page.frame)
    isVertical = true
    dividerStyle = .thin
    delegate = self
    wantsLayer = true
    layer?.masksToBounds = true
    squircle(layer, radius: squircleRadius(page.layer))
    page.layer?.cornerRadius = 0
    isHidden = page.isHidden
    page.isHidden = false
    autoresizingMask = originalMask
    parent.addSubview(self, positioned: .above, relativeTo: page)
    addArrangedSubview(page)
    addArrangedSubview(tools)
    adjustSubviews()
  }

  required init?(coder: NSCoder) { nil }

  /// Put the live page back in the same position in the window stack. Only return the
  /// keyboard when it was inside this split and the page is still on screen.
  public func restore(focus: () -> Void) {
    guard let page = arrangedSubviews.first, page !== tools, page.superview === self,
      let parent = superview else { return }
    let responder = window?.firstResponder as? NSView
    let restoreFocus = responder?.isDescendant(of: self) == true || window?.firstResponder === window
    // Give the native renderer its final size while attached to the window. CEF may
    // miss a resize performed between removing the view and putting it back.
    let target = frame
    parent.addSubview(page, positioned: .above, relativeTo: self)
    page.autoresizingMask = originalMask
    page.isHidden = isHidden
    squircle(page.layer, radius: squircleRadius(layer))
    removeFromSuperview()
    page.frame = target
    if restoreFocus && !page.isHiddenOrHasHiddenAncestor { focus() }
  }

  public override func adjustSubviews() {
    guard arrangedSubviews.count == 2 else { return }
    let wanted = preferred > 0 ? preferred : min(560, round(available * 0.4))
    let width = min(max(minimumTools, wanted), available - minimumPage)
    let (page, tools) = bounds.divided(atDistance: available - width, from: .minXEdge)
    arrangedSubviews[0].frame = page
    arrangedSubviews[1].frame = tools.divided(atDistance: dividerThickness, from: .minXEdge).remainder
  }

  public func splitView(_ splitView: NSSplitView, constrainMinCoordinate min: CGFloat, ofSubviewAt index: Int)
    -> CGFloat { minimumPage }

  public func splitView(_ splitView: NSSplitView, constrainMaxCoordinate max: CGFloat, ofSubviewAt index: Int)
    -> CGFloat { available - minimumTools }

  public override func mouseDown(with event: NSEvent) {
    if event.clickCount == 2 {
      preferred = 0
      UserDefaults.standard.removeObject(forKey: Self.widthKey)
      adjustSubviews()
      return
    }
    let before = arrangedSubviews.last?.frame.width
    super.mouseDown(with: event)
    // Remember drags only. A narrow window temporarily constrains the panel.
    if let width = arrangedSubviews.last?.frame.width, width != before {
      preferred = width
      UserDefaults.standard.set(width, forKey: Self.widthKey)
    }
  }
}

/// Native controls stay in reach even while an engine loads or reloads its inspector.
public final class InspectorPane: NSView {
  private let title = NSTextField(labelWithString: "Developer Tools")
  private let close = NSButton()
  private let dismiss: () -> Void
  public override var isFlipped: Bool { true }

  init(dismiss: @escaping () -> Void) {
    self.dismiss = dismiss
    super.init(frame: .zero)
    wantsLayer = true
    setAccessibilityRole(.group)
    setAccessibilityLabel(title.stringValue)
    title.font = .systemFont(ofSize: 12, weight: .semibold)
    title.lineBreakMode = .byTruncatingTail
    title.textColor = .secondaryLabelColor
    close.title = ""
    close.image = NSImage(systemSymbolName: "xmark", accessibilityDescription: "Close Developer Tools")
    close.bezelStyle = .accessoryBarAction
    close.showsBorderOnlyWhileMouseInside = true
    close.toolTip = "Close Developer Tools"
    close.setAccessibilityLabel("Close Developer Tools")
    close.target = self
    close.action = #selector(closeTools)
    addSubview(title)
    addSubview(close)
  }

  required init?(coder: NSCoder) { nil }

  @objc private func closeTools() { dismiss() }

  public override func draw(_ dirtyRect: NSRect) {
    NSColor.windowBackgroundColor.setFill()
    bounds.fill()
    NSColor.separatorColor.setFill()
    NSRect(x: 0, y: 29, width: bounds.width, height: 1).fill()
  }

  public override func didAddSubview(_ subview: NSView) {
    super.didAddSubview(subview)
    resizeSubviews(withOldSize: bounds.size)
  }

  public override func resizeSubviews(withOldSize oldSize: NSSize) {
    title.frame = NSRect(x: 12, y: 7, width: max(0, bounds.width - 48), height: 16)
    close.frame = NSRect(x: bounds.width - 29, y: 3, width: 24, height: 24)
    for child in subviews where child !== title && child !== close {
      child.frame = bounds.divided(atDistance: 30, from: .minYEdge).remainder
    }
  }
}
