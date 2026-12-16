import AppKit
import Network
import WebKit

// Standalone probe. No Bark or Safari data stores, new tabs, native hosts or permission prompts.
// The shipping controller's ID and permission filters remain in force in the browser.
typealias Object = [String: Any]

enum Failure: Error {
  case invalidCommand, missingContext, missingDocument, timedOut
}

// One hidden extension page per disposable profile. Never open a tab or a native host.
@MainActor
private final class OffscreenDocument: NSObject, WKNavigationDelegate {
  private let root: URL
  private var view: WKWebView?
  private var target: URL?
  private var info: Object?
  private var channel: String?
  private var requests = 0
  private var opened = 0
  private var closed = 0

  init(root: URL) { self.root = root.resolvingSymlinksInPath() }

  var activity: Object { ["requests": requests, "opened": opened, "closed": closed] }

  func discard() {
    view?.stopLoading()
    view = nil
    target = nil
    info = nil
    channel = nil
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    // Stay on the validated document. Frames and new windows aren't part of this trial.
    decisionHandler(
      action.targetFrame?.isMainFrame == true && action.request.url == target
        ? .allow : .cancel)
  }

  func handle(_ command: Object, context: WKWebExtensionContext) async -> Object {
    switch command["op"] as? String {
    case "get":
      guard let info, let channel else { return [:] }
      return ["context": info, "channel": channel]
    case "close":
      guard info != nil else { return ["error": "No open offscreen document"] }
      discard()
      closed += 1
      return [:]
    case "create":
      requests += 1
      guard view == nil else { return ["error": "Only one offscreen document is allowed"] }
      guard let raw = command["url"] as? String, let url = URL(string: raw),
        url.scheme == context.baseURL.scheme, url.host == context.baseURL.host,
        url.user == nil, url.password == nil, url.port == nil,
        ["html", "htm"].contains(url.pathExtension.lowercased()),
        let path = url.path(percentEncoded: true).removingPercentEncoding,
        !path.contains("\0"), !path.split(separator: "/").contains(".."),
        let config = context.webViewConfiguration
      else { return ["error": "Expected packaged HTML"] }
      let file = root.appendingPathComponent(path).resolvingSymlinksInPath()
      guard file.path.hasPrefix(root.path + "/"),
        (try? file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true
      else { return ["error": "Missing packaged HTML"] }

      // Limit the ordinary page-facing extension surface to runtime. This is a
      // compatibility aid, not a privilege boundary. The lab denies native hosts.
      let channel = UUID().uuidString
      let script = WKUserScript(
        source: """
          (() => {
            const runtime = globalThis.chrome?.runtime
            if (!runtime) return
            // WKWebView pages can send to the worker, but WebKit doesn't dispatch
            // worker messages to this unregistered view. Keep the relay page-local.
            const channel = new BroadcastChannel("\(channel)")
            const listeners = new Set()
            const event = runtime.onMessage
            for (const name of ["addListener","removeListener"]) {
              const original = event[name].bind(event)
              Object.defineProperty(event, name, {value(fn) {
                original(fn)
                if (name === "addListener") listeners.add(fn)
                else listeners.delete(fn)
              }})
            }
            channel.onmessage = ({ data: { id, message, url } }) => {
              if (!url) return
              let sent = false, pending = false
              const reply = value => {
                if (sent) return
                channel.postMessage({id, value})
                sent = true
              }
              for (const fn of [...listeners]) {
                try {
                  const result = fn(message, {id: runtime.id, url}, reply)
                  if (result === true) pending = true
                  if (typeof result?.then === "function") {
                    pending = true
                    result.then(reply, () => reply())
                  }
                } catch (error) { window.reportError(error) }
              }
              if (!pending) reply()
            }
            Object.defineProperty(window, Symbol(), {value:event})
            for (const key of ["chrome", "browser"]) {
              if (globalThis[key]?.runtime) {
                Object.defineProperty(globalThis, key, {value: {runtime}})
              }
            }
          })()
          """, injectionTime: .atDocumentStart, forMainFrameOnly: true)
      config.userContentController = WKUserContentController()
      config.userContentController.addUserScript(script)
      config.mediaTypesRequiringUserActionForPlayback = .all
      let page = WKWebView(frame: .zero, configuration: config)
      page.navigationDelegate = self
      view = page
      target = url
      page.load(URLRequest(url: url))
      for _ in 0..<150 {
        try? await Task.sleep(nanoseconds: 20_000_000)
        guard view === page else { return ["error": "Offscreen document was discarded"] }
        if !page.isLoading, page.url == url,
          let loaded = try? await page.evaluateJavaScript(
            "document.readyState === 'complete' && !!globalThis.chrome?.runtime?.id"
          ) as? Bool, loaded, view === page
        {
          self.channel = channel
          opened += 1
          info = [
            "contextType": "OFFSCREEN_DOCUMENT", "contextId": UUID().uuidString,
            "documentId": UUID().uuidString, "documentUrl": url.absoluteString,
            "documentOrigin": String(context.baseURL.absoluteString.dropLast()),
            "tabId": -1, "windowId": -1, "frameId": 0, "incognito": false,
          ]
          return ["channel": channel]
        }
      }
      discard()
      return ["error": "Offscreen document failed to load"]
    default: return ["error": "Unknown document command"]
    }
  }
}

// A second, related tab for testing WebKit's actual tab and opener identifiers.
@MainActor
private final class RelatedTab: NSObject, WKWebExtensionTab {
  weak var parent: Probe?
  let view: WKWebView

  init(_ parent: Probe, _ configuration: WKWebViewConfiguration) {
    self.parent = parent
    view = WKWebView(frame: .zero, configuration: configuration)
  }
  func parentTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { parent }
  func window(for context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { parent }
  func webView(for context: WKWebExtensionContext) -> WKWebView? { view }
}

@MainActor
final class Probe: NSObject, WKWebExtensionControllerDelegate, WKWebExtensionWindow,
  WKWebExtensionTab, WKNavigationDelegate
{
  private let controller: WKWebExtensionController
  private let site: WKWebView
  private var context: WKWebExtensionContext?
  private var popup: WKWebView?
  private var document: WKWebView?
  private var related: RelatedTab?
  private var address: NSKeyValueObservation?
  private var navigationError: Error?
  private var offscreen: OffscreenDocument?
  private var tracing = false
  private var events = [[String]]()

  // These two internal handlers never forward messages to an installed host.
  func webExtensionController(
    _ controller: WKWebExtensionController, sendMessage message: Any,
    toApplicationWithIdentifier name: String?, for context: WKWebExtensionContext,
    replyHandler: @escaping (Any?, (any Error)?) -> Void
  ) {
    if name == "bark.offscreen", let offscreen, context === self.context,
      let command = message as? Object
    {
      Task { @MainActor in replyHandler(await offscreen.handle(command, context: context), nil) }
      return
    }
    guard tracing, name == "bark.lab", context === self.context, events.count < 8,
      let event = message as? [String], event.count == 3
    else { return replyHandler(nil, CocoaError(.userCancelled)) }
    events.append(event.map { String($0.prefix(400)) })
    replyHandler(nil, nil)
  }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    navigationError = error
  }

  override init() {
    let store = WKWebsiteDataStore.nonPersistent()
    // WebKit uses an out-of-process network service. The local fixture rejects other destinations.
    let proxy = ProxyConfiguration(
      httpCONNECTProxy: .hostPort(
        host: "127.0.0.1", port: NWEndpoint.Port(rawValue: UInt16(CommandLine.arguments[1])!)!))
    store.proxyConfigurations = [proxy]
    let configuration = WKWebExtensionController.Configuration.nonPersistent()
    configuration.defaultWebsiteDataStore = store
    // Keep the unmodified WebKit control on its system defaults.
    if CommandLine.arguments.contains("--bark-identity") {
      ExtensionPolicy.identifyBrowser(in: configuration)
    }
    controller = WKWebExtensionController(configuration: configuration)
    let tab = WKWebViewConfiguration()
    tab.websiteDataStore = store
    tab.webExtensionController = controller
    site = WKWebView(frame: CGRect(x: 0, y: 0, width: 900, height: 600), configuration: tab)
    super.init()
    controller.delegate = self
    site.navigationDelegate = self
    // Mirror ExtensionTab.observe in the browser so same-document URL changes reach workers.
    address = site.observe(\.url, options: .new) { [weak self] _, _ in
      MainActor.assumeIsolated {
        if let self { self.controller.didChangeTabProperties(.URL, for: self) }
      }
    }
  }

  func webExtensionController(
    _ controller: WKWebExtensionController, openWindowsFor context: WKWebExtensionContext
  ) -> [any WKWebExtensionWindow] { [self] }
  func webExtensionController(
    _ controller: WKWebExtensionController, focusedWindowFor context: WKWebExtensionContext
  ) -> (any WKWebExtensionWindow)? { self }
  func tabs(for context: WKWebExtensionContext) -> [any WKWebExtensionTab] {
    if let related { return [self, related] }
    return [self]
  }
  func activeTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { self }
  func window(for context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { self }
  func webView(for context: WKWebExtensionContext) -> WKWebView? { site }

  func webExtensionController(
    _ controller: WKWebExtensionController, presentActionPopup action: WKWebExtension.Action,
    for context: WKWebExtensionContext, completionHandler: @escaping (Error?) -> Void
  ) {
    popup = action.popupWebView
    completionHandler(nil)
  }

  private func ready(_ get: () -> WKWebView?, url: URL? = nil) async throws -> WKWebView {
    for _ in 0..<150 {
      if let view = get(), !view.isLoading, let loaded = view.url, url == nil || loaded == url {
        return view
      }
      try await Task.sleep(nanoseconds: 20_000_000)
    }
    throw Failure.timedOut
  }

  func run(_ command: Object) async throws -> Any {
    let op = command["op"] as? String
    if op == "install" {
      guard let path = command["path"] as? String, let id = command["extension"] as? String,
        id.range(of: "^[a-p]{32}$", options: .regularExpression) != nil,
        let base = URL(string: "chrome-extension://\(id)/")
      else { throw Failure.invalidCommand }
      let ext = try await WKWebExtension(
        resourceBaseURL: URL(fileURLWithPath: path, isDirectory: true))
      let ctx = WKWebExtensionContext(for: ext)
      context = ctx
      ctx.uniqueIdentifier = id
      ctx.baseURL = base
      ctx.hasAccessToPrivateData = true  // This probe's ephemeral data store only.
      tracing = command["trace"] as? Bool == true
      var denied: Set<String> = ["clipboardRead", "clipboardWrite", "notifications"]
      if command["compat"] as? Bool == true,
        (ext.manifest["permissions"] as? [String])?.contains("offscreen") == true
      {
        offscreen = OffscreenDocument(root: URL(fileURLWithPath: path, isDirectory: true))
      }
      if !tracing && offscreen == nil { denied.insert("nativeMessaging") }
      ctx.grantedPermissions = Dictionary(
        uniqueKeysWithValues:
          ext.requestedPermissions.filter { !denied.contains($0.rawValue) }.map {
            ($0, Date.distantFuture)
          })
      ctx.grantedPermissionMatchPatterns = ExtensionPolicy.hostGrants(for: ext)
      if tracing, let raw = command["fixture"] as? String, let url = URL(string: raw),
        url.host == "127.0.0.1"
      {
        site.load(URLRequest(url: url))
        _ = try await ready({ site }, url: url)
      }
      try controller.load(ctx)
      controller.didOpenWindow(self)
      controller.didOpenTab(self)
      controller.didActivateTab(self)
      return [
        "version": ext.version ?? "", "background": ext.hasBackgroundContent,
        "hosts": ctx.grantedPermissionMatchPatterns.keys.map(\.string).sorted(),
        "requested": ext.requestedPermissions.map(\.rawValue).sorted(),
        "parseErrors": ext.errors.map(\.localizedDescription),
      ] as Object
    }
    guard let ctx = context else { throw Failure.missingContext }
    switch op {
    case "worker":
      guard ctx.webExtension.hasBackgroundContent else { return false }
      let seconds = command["confirm"] as? Bool == true ? 12 : 5
      try await ExtensionStartup.start(ctx, timeout: .seconds(seconds))
      return true
    case "trace": return events
    case "offscreenActivity": return offscreen?.activity ?? [:]
    case "openRelated", "replaceRelated":
      guard let url = site.url, url.host == "127.0.0.1" else { throw Failure.invalidCommand }
      let next = RelatedTab(self, site.configuration)
      next.view.load(URLRequest(url: url))
      _ = try await ready({ next.view }, url: url)
      let previous = related
      related = next
      if let previous {
        controller.didReplaceTab(previous, with: next)
      } else {
        controller.didOpenTab(next)
      }
      return true
    case "navigate":
      guard let raw = command["url"] as? String, let url = URL(string: raw), url.host == "127.0.0.1"
      else { throw Failure.invalidCommand }
      navigationError = nil
      site.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData))
      try await Task.sleep(nanoseconds: 100_000_000)
      if let navigationError { throw navigationError }
      _ = try await ready({ site }, url: url)
      return true
    case "document":
      guard let config = ctx.webViewConfiguration else { throw Failure.missingDocument }
      let url = ctx.baseURL.appendingPathComponent("manifest.json")
      document = WKWebView(frame: .zero, configuration: config)
      document?.load(URLRequest(url: url))
      _ = try await ready({ document }, url: url)
      return true
    case "popup":
      guard ctx.action(for: self)?.presentsPopup == true else { return false }
      ctx.performAction(for: self)
      let view = try await ready({ popup })
      return view.url?.host == ctx.uniqueIdentifier
    case "script":
      let target = command["target"] as? String
      guard let view = target == "site" ? site : (target == "popup" ? popup : document),
        let code = command["code"] as? String
      else { throw Failure.missingDocument }
      return try await withCheckedThrowingContinuation { (reply: CheckedContinuation<Any, Error>) in
        view.callAsyncJavaScript("return await (\(code))", arguments: [:], in: nil, in: .page) {
          reply.resume(with: $0)
        }
      }
    case "errors":
      return ctx.errors.map(\.localizedDescription)
    case "unload":
      offscreen?.discard()
      offscreen = nil
      ctx.action(for: self)?.closePopup()
      if let related { controller.didCloseTab(related) }
      controller.didCloseTab(self)
      controller.didCloseWindow(self)
      try controller.unload(ctx)
      return controller.extensionContexts.isEmpty
    default: throw Failure.invalidCommand
    }
  }
}

@main
struct WebKitProbe {
  @MainActor static func main() async {
    _ = NSApplication.shared
    WKWebExtension.MatchPattern.registerCustomURLScheme("chrome-extension")
    let host = Probe()
    let lines = AsyncStream<String> { continuation in
      DispatchQueue.global().async {
        while let line = readLine() { continuation.yield(line) }
        continuation.finish()
      }
    }
    for await line in lines {
      guard let cmd = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? Object,
        let serial = cmd["serial"] as? Int
      else { continue }
      var reply: Object = ["_tag": "Result", "id": serial]
      do { reply["value"] = try await host.run(cmd) } catch {
        reply["error"] = error is Failure ? String(describing: error) : String(describing: error)
      }
      if let data = try? JSONSerialization.data(withJSONObject: reply) {
        print(String(decoding: data, as: UTF8.self))
        fflush(stdout)
      }
    }
  }
}
