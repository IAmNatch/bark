import AppKit

/// A view that draws its own parts, and lights them under the pointer, over Rune's view.
protocol PointerCover: NSView {}
extension SurfaceView: PointerCover {}

/// Where a pointer move over Rune's view goes, when it reaches the relay.
enum PointerRoute: Equatable {
  /// Rune's view is the first responder and AppKit gave it the move already.
  case heard
  /// Rune's view hears the move: the pointer is on it, or on a page in its stack.
  case move
  /// A surface over Rune's view has the pointer, which has left what Rune draws.
  case leave
}

/// Rune's view (winit's) hears the pointer move only as the window's first responder: AppKit sends
/// a mouse-moved event to whichever view holds the keyboard. A page or a surface does whenever it
/// was clicked or focused, so nothing Rune draws lit up under the pointer from then on, hover and
/// pointer groups alike. The relay owns a tracking area of its own over Rune's view, which AppKit
/// fills with every move whoever has the keyboard, and hands each move on that Rune would miss.
final class PointerRelay: NSResponder {
  private weak var shell: NSView?
  // A leave already sent: Rune's pointer stays away until it is over Rune's view again.
  private var away = false

  @discardableResult
  static func install(on shell: NSView) -> PointerRelay {
    let relay = PointerRelay(shell)
    // Kept alive by the tracking area, which the view keeps as long as it lives.
    shell.addTrackingArea(
      NSTrackingArea(
        rect: .zero, options: [.mouseMoved, .activeAlways, .inVisibleRect], owner: relay,
        userInfo: nil))
    return relay
  }

  private init(_ shell: NSView) {
    self.shell = shell
    super.init()
  }

  required init?(coder: NSCoder) { nil }

  /// The route of a move: `responder` is the window's, and `hit` the view under the pointer.
  static func route(shell: NSView, responder: NSResponder?, hit: NSView?) -> PointerRoute {
    if responder === shell { return .heard }
    var view = hit
    while let at = view, at !== shell {
      if at is PointerCover { return .leave }
      view = at.superview
    }
    return .move
  }

  override func mouseMoved(with event: NSEvent) {
    guard let shell, let window = shell.window, event.window === window else { return }
    let at = shell.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow
    switch Self.route(shell: shell, responder: window.firstResponder, hit: shell.hitTest(at)) {
    case .heard: away = false
    case .move:
      away = false
      shell.mouseMoved(with: event)
    case .leave:
      if !away { shell.mouseExited(with: event) }
      away = true
    }
  }
}

/// For `cargo test`: a page or a surface holding the keyboard no longer keeps the pointer from
/// Rune's view, and a surface over it takes the pointer from it. 0 when every case holds.
@_cdecl("bark_pointer_check")
public func pointerCheck() -> Int32 {
  final class Cover: NSView, PointerCover {}
  let shell = NSView(frame: NSRect(x: 0, y: 0, width: 400, height: 300))
  let stack = NSView(frame: shell.bounds)
  let page = NSView(frame: NSRect(x: 200, y: 0, width: 200, height: 300))
  let cover = Cover(frame: shell.bounds)
  let part = NSView(frame: NSRect(x: 10, y: 10, width: 20, height: 20))
  shell.addSubview(stack)
  stack.addSubview(page)
  stack.addSubview(cover)
  cover.addSubview(part)
  let relay = PointerRelay.install(on: shell)
  let cases: [(NSResponder?, NSView?, PointerRoute)] = [
    (shell, shell, .heard),
    // The sidebar under the pointer while a page has the keyboard.
    (page, shell, .move),
    (page, nil, .move),
    (page, page, .move),
    // Clicked into a surface, then back over the sidebar.
    (cover, shell, .move),
    (page, cover, .leave),
    (cover, part, .leave),
    (nil, shell, .move),
  ]
  for (index, (responder, hit, want)) in cases.enumerated()
  where PointerRelay.route(shell: shell, responder: responder, hit: hit) != want {
    return Int32(index + 1)
  }
  let relays = shell.trackingAreas.filter {
    $0.owner === relay && $0.options.contains(.mouseMoved) && $0.options.contains(.activeAlways)
  }
  return relays.count == 1 ? 0 : 100
}
