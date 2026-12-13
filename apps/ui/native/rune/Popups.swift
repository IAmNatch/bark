import AppKit
import WebKit

private final class PopupWindow: NSWindow {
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

// Feature-sized windows need WebKit's supplied configuration to keep window.opener
// and the page's profile. Ordinary target=_blank links still go through Bark's tab/Peek policy.
final class PagePopups: NSObject, WKUIDelegate, WKNavigationDelegate, NSWindowDelegate {
  private let id: Int
  private var windows: [NSWindow: NSKeyValueObservation] = [:]
  init(_ id: Int) { self.id = id }

  func webView(
    _ view: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
    for action: WKNavigationAction, windowFeatures features: WKWindowFeatures
  ) -> WKWebView? {
    guard action.targetFrame == nil, let url = action.request.url else { return nil }
    guard
      features.width != nil || features.height != nil
        || features.toolbarsVisibility?.boolValue == false
    else {
      emit("Open", id, ["url": url.absoluteString])
      return nil
    }
    guard ["https", "http", "about"].contains(url.scheme ?? "") else { return nil }
    let screen = view.window?.screen?.visibleFrame ?? NSScreen.main?.visibleFrame ?? view.frame
    let size = NSSize(
      width: min(screen.width, max(320, CGFloat(features.width?.doubleValue ?? 540))),
      height: min(screen.height - 40, max(240, CGFloat(features.height?.doubleValue ?? 640))))
    let frame = NSRect(origin: .zero, size: size)
    let window = PopupWindow(
      contentRect: frame, styleMask: [.titled, .closable, .resizable, .miniaturizable],
      backing: .buffered, defer: false)
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.contentMinSize = NSSize(width: 320, height: 240)
    let page = WKWebView(frame: frame, configuration: configuration)
    page.uiDelegate = self
    page.navigationDelegate = self
    window.contentView = page
    windows[window] = page.observe(\.url, options: [.initial, .new]) { [weak window] page, _ in
      window?.title = page.url?.host ?? "Bark"
    }
    window.center()
    window.makeKeyAndOrderFront(nil)
    return page
  }

  func webView(
    _ view: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    decisionHandler(
      ["https", "http", "about", "data", "blob"].contains(action.request.url?.scheme ?? "")
        ? .allow : .cancel)
  }

  func webViewDidClose(_ view: WKWebView) { view.window?.close() }

  func windowWillClose(_ notification: Notification) {
    guard let window = notification.object as? NSWindow else { return }
    windows.removeValue(forKey: window)
    (window.contentView as? WKWebView)?.stopLoading()
    window.contentView = nil
  }

  func closeAll() {
    for window in Array(windows.keys) { window.close() }
  }
}
