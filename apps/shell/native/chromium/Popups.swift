import AppKit
import BarkHost

// The windows a Chromium page opens for itself (`src/popups.rs`), as WebKit's pages open theirs
// (`webkit/Popups.swift`): a window beside the browser's with a container for the browser Chromium makes
// for it, so the page keeps `window.opener`. Its container is a page's (`ChromiumView`), under Swift's id
// for the popup, below every page's, so its dialogs are sheets over its own window.

/// A popup's window: ⌘W closes it, as it does WebKit's.
private final class ChromiumPopupWindow: NSWindow {
  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if event.modifierFlags.intersection([.command, .option, .control, .shift]) == .command,
      event.charactersIgnoringModifiers == "w"
    {
      performClose(nil)
      return true
    }
    return super.performKeyEquivalent(with: event)
  }
}

/// Tells Rust, once, that a popup's window is closing, which closes its browser.
private final class ChromiumPopupCloser: NSObject, NSWindowDelegate {
  let token: Int
  let closed: @convention(c) (Int) -> Void
  var told = false
  init(_ token: Int, _ closed: @escaping @convention(c) (Int) -> Void) {
    self.token = token
    self.closed = closed
  }
  func windowWillClose(_ notification: Notification) {
    if told { return }
    told = true
    closed(token)
  }
}

/// Each popup's window and what hears it close, by Rust's token for it.
private var chromiumPopups = [Int: (window: NSWindow, closer: ChromiumPopupCloser)]()

/// Makes a popup's window of the size its page asked, within the screen, centred, with a container that
/// fills it, lent to Rust (`passRetained`) until `bark_chromium_popup_release`.
@_cdecl("bark_chromium_popup")
public func chromiumPopup(
  _ token: Int, _ width: Double, _ height: Double, _ closed: @escaping @convention(c) (Int) -> Void
) -> UnsafeMutableRawPointer? {
  let screen = NSApp.keyWindow?.screen?.visibleFrame ?? NSScreen.main?.visibleFrame
  let wanted = NSSize(width: max(320, CGFloat(width)), height: max(240, CGFloat(height)))
  let size = NSSize(
    width: min(screen?.width ?? wanted.width, wanted.width),
    height: min((screen?.height ?? wanted.height + 40) - 40, wanted.height))
  let frame = NSRect(origin: .zero, size: size)
  let window = ChromiumPopupWindow(
    contentRect: frame, styleMask: [.titled, .closable, .resizable, .miniaturizable],
    backing: .buffered, defer: false)
  window.isReleasedWhenClosed = false
  window.contentMinSize = NSSize(width: 320, height: 240)
  window.title = "Bark"
  let view = ChromiumView(frame: frame)
  view.wantsLayer = true
  view.autoresizingMask = [.width, .height]
  window.contentView = view
  let closer = ChromiumPopupCloser(token, closed)
  window.delegate = closer
  chromiumPopups[token] = (window, closer)
  chromiumAdopt(-token, view)
  window.center()
  window.makeKeyAndOrderFront(nil)
  return Unmanaged.passRetained(view).toOpaque()
}

/// Gives back a popup's container once its browser is gone, and closes its window if it is still open.
@_cdecl("bark_chromium_popup_release")
public func chromiumPopupRelease(_ token: Int, _ pointer: UnsafeMutableRawPointer) {
  let view = Unmanaged<ChromiumView>.fromOpaque(pointer).takeRetainedValue()
  chromiumDismiss(-token)
  chromiumForget(-token, view)
  guard let (window, closer) = chromiumPopups.removeValue(forKey: token) else { return }
  // Rust already knows: its browser is what went.
  closer.told = true
  window.contentView = nil
  window.close()
}

/// Names a popup's window by the host its page shows.
@_cdecl("bark_chromium_popup_title")
public func chromiumPopupTitle(_ token: Int, _ title: UnsafePointer<CChar>) {
  chromiumPopups[token]?.window.title = String(cString: title)
}

/// A popup's page shows an element full screen, or stops: its window goes full screen with it.
@_cdecl("bark_chromium_popup_fullscreen")
public func chromiumPopupFullscreen(_ token: Int, _ value: Bool) {
  guard let window = chromiumPopups[token]?.window else { return }
  if window.styleMask.contains(.fullScreen) != value { window.toggleFullScreen(nil) }
}
