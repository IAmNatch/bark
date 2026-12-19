import AppKit
import BarkHost
import WebKit

/// WebKit can deliver the previous frontend's load after another connect, which makes it
/// attach below the page. Keep one connection until that load completes, even on a fast toggle.
final class PageInspector {
  private let inspector: NSObject
  let frontend: WKWebView
  var split: InspectorSplit?
  private var loading: NSKeyValueObservation?
  private var selection: String?

  init?(_ tab: Tab) {
    guard let inspector = WebKitPrivate.object(tab.view, "_inspector") as? NSObject,
      WebKitPrivate.answers(inspector, "close"), WebKitPrivate.answers(inspector, "inspectorWebView"),
      WebKitPrivate.callVoid(inspector, "connect") else { return nil }
    guard let frontend = WebKitPrivate.object(inspector, "inspectorWebView") as? WKWebView else {
      WebKitPrivate.callVoid(inspector, "close")
      return nil
    }
    self.inspector = inspector
    self.frontend = frontend
    loading = frontend.observe(\.isLoading, options: [.new]) { [weak self, weak tab] view, _ in
      guard !view.isLoading else { return }
      DispatchQueue.main.async {
        guard let self, let tab, tab.host.inspector === self else { return }
        self.loading = nil
        if self.split == nil { tab.closeInspector() } else if let path = self.selection { self.select(path) }
      }
    }
  }

  func remove(from tab: Tab) {
    selection = nil
    guard let split else { return }
    self.split = nil
    frontend.removeFromSuperview()
    split.restore { tab.view.window?.makeFirstResponder(tab.view) }
    engineLine.emit("Inspector", tab.id, ["value": false])
  }

  func close(in tab: Tab) {
    if loading != nil && pages[tab.id] === tab {
      remove(from: tab)
      return
    }
    // WebKit can reset the inspected view to its parent's full width during detach.
    // Restore the shell's bounds only once that synchronous work has finished.
    let frame = tab.surface.frame
    tab.host.inspector = nil
    WebKitPrivate.callVoid(inspector, "close")
    remove(from: tab)
    if !tab.host.fullscreen { tab.view.frame = frame }
  }

  func select(_ path: String) {
    if loading != nil {
      selection = path
      return
    }
    selection = nil
    frontend.callAsyncJavaScript(
      """
      const wi = globalThis.WI;
      wi?.domManager?.pushNodeByPathToFrontend?.(path, id => {
        const node = wi.domManager.nodeForId(id);
        if (!node) return;
        wi.showElementsTab();
        wi.showMainFrameDOMTree(node, {ignoreSearchTab: true});
      });
      """, arguments: ["path": path], in: nil, in: .page, completionHandler: nil)
  }
}

extension Tab {
  var surface: NSView { host.inspector?.split ?? view }

  func openInspector(at point: NSPoint? = nil) {
    guard !host.fullscreen else { return }
    if let point {
      inspectElement(at: point)
    } else if host.inspector?.split != nil {
      closeInspector()
    } else {
      _ = dockInspector()
    }
  }

  private func dockInspector() -> PageInspector? {
    guard !host.fullscreen, view.superview != nil else { return nil }
    if let session = host.inspector, session.split != nil { return session }
    if let session = host.inspector ?? PageInspector(self),
      let split = InspectorSplit(page: view, dismiss: { [weak self] in self?.closeInspector() })
    {
      host.inspector = session
      session.split = split
      split.tools.addSubview(session.frontend)
      engineLine.emit("Inspector", id, ["value": true])
      return session
    }
    guard let window = view.window else { return nil }
    let alert = NSAlert()
    alert.messageText = "Inspect this page from Safari"
    alert.informativeText =
      "In Safari, turn on Show features for web developers in Settings ▸ Advanced, then choose this page under Develop ▸ \(Foundation.Host.current().localizedName ?? "this Mac") ▸ Bark."
    alert.beginSheetModal(for: window, completionHandler: nil)
    return nil
  }

  func closeInspector() { host.inspector?.close(in: self) }

  func inspectorClosed() {
    guard let session = host.inspector else { return }
    DispatchQueue.main.async { [weak self] in
      guard let self, self.host.inspector === session else { return }
      session.remove(from: self)
      self.host.inspector = nil
    }
  }

  /// WebKit's menu action calls "show", which takes the frontend out of the split.
  /// Keep WebKit's menu label and use the same path as an Inspect Element command.
  func routeInspector(_ menu: NSMenu, at point: NSPoint) {
    guard let item = menu.items.first(where: {
      $0.identifier?.rawValue == "WKMenuItemIdentifierInspectElement"
    }) else { return }
    item.target = self
    item.action = #selector(inspectFromMenu)
    item.representedObject = NSValue(point: point)
  }

  @objc private func inspectFromMenu(_ item: NSMenuItem) {
    guard let point = (item.representedObject as? NSValue)?.pointValue else { return }
    openInspector(at: point)
  }

  /// Resolve the hit before the viewport shrinks. Web Inspector addresses a node by pairs
  /// of sibling index and name, skipping whitespace-only text. Pass the result as data to
  /// the frontend, never as source. If the node goes away the tools still open.
  func inspectElement(at point: NSPoint) {
    let original = host.inspector?.split
    let scale = view.pageZoom * view.magnification
    view.callAsyncJavaScript(
      """
      let node = document.elementFromPoint(x, y), path = [];
      while (node?.parentNode) {
        let index = 0;
        for (let prev = node.previousSibling; prev; prev = prev.previousSibling)
          if (prev.nodeType !== Node.TEXT_NODE || prev.textContent.trim()) index++;
        path.unshift(index, node.nodeName);
        node = node.parentNode;
      }
      return path.join(",");
      """, arguments: ["x": point.x / scale, "y": point.y / scale], in: nil, in: .defaultClient
    ) { [weak self] result in
      guard let self, pages[self.id] === self, self.host.inspector?.split === original,
        let session = self.dockInspector(),
        case .success(let value) = result, let path = value as? String, !path.isEmpty
      else { return }
      session.select(path)
    }
  }
}
