import AppKit
import BarkHost

final class Surface: NSView { override var isFlipped: Bool { true } }
final class Host: NSObject, NSWindowDelegate {
  var promotesOnZoom = false
  let window: NSWindow
  let id: Int
  init(_ id: Int, _ cmd: Object) {
    self.id = id
    promotesOnZoom = cmd["role"] as? String == "little"
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: cmd.number("width"), height: cmd.number("height")),
      styleMask: [.titled, .resizable, .closable, .miniaturizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    super.init()
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.minSize = NSSize(width: cmd.number("minWidth"), height: cmd.number("minHeight"))
    if cmd["fullScreenable"] as? Bool == false { window.collectionBehavior.insert(.fullScreenNone) }
    window.title = "Bark"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.contentView = Surface()
    window.center()
  }
  func windowShouldZoom(_ window: NSWindow, toFrame newFrame: NSRect) -> Bool {
    // Let Little Arc perform its own growth into a tab from the current frame.
    guard promotesOnZoom else { return true }
    emit("Maximized", id)
    return false
  }
  func windowShouldClose(_ sender: NSWindow) -> Bool {
    emit("Close", id)
    return false
  }
  func windowDidMove(_ notification: Notification) { publishBounds() }
  func windowDidResize(_ notification: Notification) { publishBounds() }
  func publishBounds() {
    guard let size = window.contentView?.bounds.size else { return }
    let origin = window.contentRect(forFrameRect: window.frame).origin
    emit("Size", id, ["x": origin.x, "y": origin.y, "width": size.width, "height": size.height])
  }
  func windowDidBecomeKey(_ notification: Notification) { emit("Key", id, ["active": true]) }
  func windowDidResignKey(_ notification: Notification) { emit("Key", id, ["active": false]) }
  func windowDidMiniaturize(_ notification: Notification) { emit("Minimized", id, ["value": true]) }
  func windowDidDeminiaturize(_ notification: Notification) {
    emit("Minimized", id, ["value": false])
  }
  func windowDidEnterFullScreen(_ notification: Notification) {
    emit("FullScreen", id, ["value": true])
  }
  func windowDidExitFullScreen(_ notification: Notification) {
    emit("FullScreen", id, ["value": false])
  }
}
private var windows = [Int: Host]()
public func secondaryWindow(_ id: Int) -> NSWindow? { windows[id]?.window }
public func secondaryId(_ window: NSWindow?) -> Int? {
  windows.first(where: { $0.value.window === window })?.key
}

/// Secondary windows belong to the desktop, even when they contain only UI.
public func windowCommand(_ op: String, _ id: Int, _ cmd: Object) -> Bool {
  let window = windows[id]?.window
  let value = cmd["value"] as? Bool ?? false
  switch op {
  case "window":
    let host = Host(id, cmd)
    windows[id] = host
    host.publishBounds()
  case "frame":
    if let window { window.setFrame(window.frameRect(forContentRect: cmd.rect), display: true) }
  case "buttons":
    for button: NSWindow.ButtonType in [.closeButton, .miniaturizeButton, .zoomButton] {
      window?.standardWindowButton(button)?.isHidden = !value
    }
  case "show":
    window?.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  case "showInactive": window?.orderBack(nil)
  case "focusWindow": window?.makeKey()
  case "close": windows.removeValue(forKey: id)?.window.close()
  case "fullscreen":
    if window?.styleMask.contains(.fullScreen) != value { window?.toggleFullScreen(nil) }
  case "minimize": window?.miniaturize(nil)
  case "maximize":
    // Match a title-bar double-click without synchronously animating a
    // simulated press of the green button before the delegate sees it.
    window?.zoom(nil)
  case "clipboard":
    if let text = cmd["value"] as? String {
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(text, forType: .string)
    }
  default: return false
  }
  return true
}
