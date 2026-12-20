import AppKit
import BarkHost
import QuartzCore

/// Arc's link preview (`LinkPreview.ts` in the UI, `link-preview.ts` in the protocol): the link under the
/// pointer in a capsule at the bottom left of the page it is over. A sibling of the web surfaces that
/// takes no pointer, so the link under it stays the page's, as the toast does (`Toast.swift`). The shell
/// sends the words, space colour, material and page frame. The 24 point capsule sits 6 points
/// from the page's corner and keeps its white rim on the plain background.
final class LinkPreviewSurface: NSView {
  private let bubble = GlassPill(frame: .zero)
  private var shade = NSColor.black
  private var parts: [(text: String, emphasized: Bool)] = []
  private let label = NSTextField(labelWithString: "")
  weak var surface: NSView?
  /// The page's frame in the window, top left first, as the shell has it.
  private var page: NSRect?
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override init(frame: NSRect) {
    super.init(frame: frame)
    isHidden = true
    wantsLayer = true
    bubble.content.layer?.cornerRadius = 12
    bubble.content.layer?.cornerCurve = .continuous
    bubble.content.layer?.borderColor = NSColor(white: 1, alpha: 0.2).cgColor
    label.lineBreakMode = .byTruncatingMiddle
    label.maximumNumberOfLines = 1
    addSubview(bubble)
    bubble.content.addSubview(label)
    setAccessibilityElement(false)
  }

  required init?(coder: NSCoder) { nil }

  /// `{ lead, emphasis, trail, fill, x, y, width, height }`, or none of them while no link is under the
  /// pointer.
  func update(_ cmd: Object) {
    guard let fill = cmd["fill"] as? String, let x = cmd["x"] as? Double, let y = cmd["y"] as? Double,
      let width = cmd["width"] as? Double, let height = cmd["height"] as? Double
    else {
      page = nil
      parts = []
      isHidden = true
      return
    }
    parts = ["lead", "emphasis", "trail"].compactMap { key in
      guard let text = cmd[key] as? String, !text.isEmpty else { return nil }
      return (text, key == "emphasis")
    }
    shade = Self.color(fill)
    bubble.configure(glass: cmd["material"] as? String == "glass", dark: cmd["dark"] as? Bool == true)
    page = NSRect(x: x, y: y, width: width, height: height)
    isHidden = parts.isEmpty
    paint()
    place()
  }

  private func paint() {
    let font = NSFont.systemFont(ofSize: 12, weight: .medium)
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineBreakMode = .byTruncatingMiddle
    let dim = bubble.hasGlass ? NSColor.secondaryLabelColor : NSColor(white: 175 / 255, alpha: 1)
    let emphasis = bubble.hasGlass ? NSColor.labelColor : NSColor.white
    let shown = NSMutableAttributedString()
    for (part, emphasized) in parts {
      let color = emphasized ? emphasis : dim
      shown.append(
        NSAttributedString(
          string: part, attributes: [.font: font, .foregroundColor: color, .paragraphStyle: paragraph]))
    }
    label.attributedStringValue = shown
    bubble.content.layer?.borderWidth = bubble.hasGlass ? 0 : 1
    bubble.content.layer?.backgroundColor = bubble.hasGlass ? nil : shade.cgColor
  }

  func updateDisplayOptions() {
    bubble.updateMaterial()
    paint()
    place()
  }

  func place() {
    guard !isHidden, let page, let parent = superview, let surface else { return }
    frame = parent.bounds
    // The shell's frame is the flipped stack's; this view is the window's, its origin at the bottom.
    let corner = convert(NSPoint(x: page.minX, y: page.maxY), from: surface)
    let room = max(0, page.width - 12)
    let width = min(ceil(label.attributedStringValue.size().width) + 20, room)
    bubble.frame = NSRect(x: corner.x + 6, y: corner.y + 6, width: width, height: 24)
    let line = ceil(label.intrinsicContentSize.height)
    // A label keeps two points clear of its words on either side.
    label.frame = NSRect(
      x: 8, y: (24 - line) / 2, width: max(0, width - 16),
      height: line)
  }

  /// `#rrggbb`, as the shell writes the fill.
  private static func color(_ hex: String) -> NSColor {
    let n = UInt32(hex.dropFirst(), radix: 16) ?? 0x121212
    return NSColor(
      srgbRed: CGFloat(n >> 16) / 255, green: CGFloat((n >> 8) & 255) / 255,
      blue: CGFloat(n & 255) / 255, alpha: 1)
  }
}
