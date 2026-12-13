import AppKit
import ImageIO
import UniformTypeIdentifiers
import WebKit

// Only the parent owns stdin. Web pages never receive this transport.
typealias Object = [String: Any]
func emit(_ tag: String, _ id: Int, _ fields: Object = [:]) {
  var event = fields
  event["_tag"] = tag
  event["id"] = id
  guard var line = try? JSONSerialization.data(withJSONObject: event) else { return }
  #if EMBEDDED
  String(decoding: line, as: UTF8.self).withCString(barkEmit)
  #else
  line.append(10)
  FileHandle.standardOutput.write(line)
  #endif
}
func reply(_ id: Int, _ value: Any? = nil, _ error: Error? = nil) {
  var result: Object = ["value": value ?? NSNull()]
  if let error { result["error"] = error.localizedDescription }
  if !JSONSerialization.isValidJSONObject(result) {
    result = ["value": NSNull(), "error": "Unsupported JavaScript result"]
  }
  emit("Result", id, result)
}
let invalid = URLError(.unsupportedURL)
#if !RUNE
#if EMBEDDED
var assetsRoot: URL?
#else
let assetsRoot: URL? = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
  .resolvingSymlinksInPath()
#endif
final class Assets: NSObject, WKURLSchemeHandler {
  var requests = [Int: WKURLSchemeTask]()
  var next = 0
  func finish(_ task: WKURLSchemeTask, _ data: Data, _ mime: String) {
    guard let url = task.request.url, !mime.isEmpty else {
      task.didFailWithError(invalid)
      return
    }
    task.didReceive(
      URLResponse(
        url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: nil))
    task.didReceive(data)
    task.didFinish()
  }
  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    guard let url = task.request.url else {
      task.didFailWithError(invalid)
      return
    }
    if url.scheme != "bark-ui" {
      next += 1
      requests[next] = task
      emit("Resource", next, ["url": url.absoluteString])
      return
    }
    guard let root = assetsRoot else { task.didFailWithError(invalid); return }
    let file = root.appendingPathComponent(url.path).standardizedFileURL.resolvingSymlinksInPath()
    guard url.host == "app", file.path.hasPrefix(root.path + "/"),
      let data = try? Data(contentsOf: file)
    else {
      task.didFailWithError(invalid)
      return
    }
    let mime =
      file.pathExtension == "js"
      ? "text/javascript"
      : UTType(filenameExtension: file.pathExtension)?.preferredMIMEType
        ?? "application/octet-stream"
    finish(task, data, mime)
  }
  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
    requests = requests.filter { $0.value !== task }
  }
}
let assets = Assets()
let bridge = """
  (() => {
   const send=(channel,payload=null)=>window.webkit.messageHandlers.bark.postMessage({channel,payload})
   const listeners=new Map()
   const listen=(channel,fn)=>{
    const set=listeners.get(channel) || new Set()
    set.add(fn)
    listeners.set(channel,set)
    return ()=>set.delete(fn)
   }
   window.bark=Object.freeze({
    ready:()=>send('bark:ready'), send:command=>send('bark:command',command),
    onState:fn=>listen('bark:state',fn),onHistory:fn=>listen('bark:history',fn)
   })
   window.receiveBark=(channel,payload)=>listeners.get(channel)?.forEach(fn=>fn(payload))
  })()
  """
#endif
var stores = [String: WKWebsiteDataStore]()
/// A profile's website data: kept on disk under `store`, a UUID, from macOS 14, and in memory otherwise.
/// A profile without one is private or experimental and never shares Safari's or Electron's data.
func dataStore(_ profile: String, _ id: String?) -> WKWebsiteDataStore {
  if let existing = stores[profile] { return existing }
  var made = WKWebsiteDataStore.nonPersistent()
  if #available(macOS 14.0, *), let id, let uuid = UUID(uuidString: id) {
    made = WKWebsiteDataStore(forIdentifier: uuid)
  }
  stores[profile] = made
  return made
}
/// A cookie as both engines give and take it (`CookieDetails`): one for its host alone has no `domain`.
func cookieDetails(_ cookie: HTTPCookie) -> [String: Any] {
  let shared = cookie.domain.hasPrefix(".")
  let host = shared ? String(cookie.domain.dropFirst()) : cookie.domain
  var details: [String: Any] = [
    "url": "\(cookie.isSecure ? "https" : "http")://\(host)\(cookie.path)",
    "name": cookie.name, "value": cookie.value, "path": cookie.path,
    "secure": cookie.isSecure, "httpOnly": cookie.isHTTPOnly,
    // WebKit reads `SameSite=None` as no policy, and sends a cookie without one cross-site, as None does.
    "sameSite": cookie.sameSitePolicy == .sameSiteStrict
      ? "strict"
      : cookie.sameSitePolicy == .sameSiteLax
        ? "lax" : cookie.isSecure ? "no_restriction" : "unspecified",
  ]
  if shared { details["domain"] = cookie.domain }
  if let expires = cookie.expiresDate { details["expirationDate"] = expires.timeIntervalSince1970 }
  return details
}
/// The cookie `details` describe. Without a domain it is the URL's host's alone.
func makeCookie(_ details: [String: Any]) -> HTTPCookie? {
  guard let name = details["name"] as? String, let value = details["value"] as? String,
    let url = (details["url"] as? String).flatMap({ URL(string: $0) })
  else { return nil }
  var properties: [HTTPCookiePropertyKey: Any] = [
    .name: name, .value: value, .path: details["path"] as? String ?? "/", .originURL: url,
  ]
  if let domain = details["domain"] as? String { properties[.domain] = domain }
  if details["secure"] as? Bool == true { properties[.secure] = "TRUE" }
  if details["httpOnly"] as? Bool == true { properties[HTTPCookiePropertyKey("HttpOnly")] = "TRUE" }
  if let expires = details["expirationDate"] as? Double {
    properties[.expires] = Date(timeIntervalSince1970: expires)
  }
  switch details["sameSite"] as? String {
  case "lax": properties[.sameSitePolicy] = HTTPCookieStringPolicy.sameSiteLax.rawValue
  case "strict": properties[.sameSitePolicy] = HTTPCookieStringPolicy.sameSiteStrict.rawValue
  default: break
  }
  return HTTPCookie(properties: properties)
}
/// A web page's view, which tells Bark of the keys it acts on (`PageHandlers.keyDown`). The page gets
/// them too: WebKit hands a key to the page before it can say whether the page used it.
final class PageWebView: WKWebView {
  var keyDown: ((NSEvent) -> Void)?
  override func keyDown(with event: NSEvent) {
    keyDown?(event)
    super.keyDown(with: event)
  }
}

final class Tab: NSObject, WKNavigationDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
  let id: Int
  let ui: Bool
  #if RUNE
    private lazy var popups = PagePopups(id)
    private var iconNavigation = 0
  #endif
  #if EMBEDDED
  let container = WebSurface()
  #endif
  let view: WKWebView
  // WebKit can release named worlds between evaluations. Keep each one for the tab's lifetime
  // so isolated scripts can observe their own state across calls, including video frame counts.
  private var worlds = [Int: WKContentWorld]()
  func scriptWorld(_ id: Int?) -> WKContentWorld {
    guard let id else { return .page }
    if let world = worlds[id] { return world }
    let world = WKContentWorld.world(name: "Bark-\(id)")
    worlds[id] = world
    return world
  }
  var title: NSKeyValueObservation?
  var address: NSKeyValueObservation?
  private var keySerial = 0
  private var keyReply: ((Any?, String?) -> Void)?
  init(_ id: Int, _ profile: String?, _ storeId: String?, _ keyScript: String?) {
    self.id = id
    ui = profile == nil
    let config = WKWebViewConfiguration()
    if let profile {
      // EZDRM selects its public FairPlay demo by user agent. Only the opt-in test needs this.
      let environment = ProcessInfo.processInfo.environment
      #if EMBEDDED
      let test = environment["BARK_TRIAL_SMOKE"] == "1"
      #else
      let test = true
      #endif
      if test && environment["BARK_TRIAL_FAIRPLAY"] == "1" {
        config.applicationNameForUserAgent = "Bark/1.0 Safari/605.1.15"
      }
      config.websiteDataStore = dataStore(profile, storeId)
    } else {
      #if !RUNE
      config.websiteDataStore = .nonPersistent()
      for scheme in ["bark-ui", "bark-icon", "bark-file", "bark-snapshot"] {
        config.setURLSchemeHandler(assets, forURLScheme: scheme)
      }
      config.userContentController.addUserScript(
        WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
      #endif
    }
    let page = PageWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 700), configuration: config)
    view = page
    super.init()
    if !ui {
      if let keyScript {
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "securityKey")
        config.userContentController.addUserScript(
          WKUserScript(source: keyScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
      }
      // Escape closes what Bark lays over the page (Peek, a permission prompt), as it does over Chromium's.
      page.keyDown = { [weak self] event in
        if let self, event.keyCode == 53 { emit("KeyDown", self.id, ["key": "Escape"]) }
      }
    }
    #if EMBEDDED
    container.addSubview(view)
    #endif
    #if RUNE
      if !ui { view.uiDelegate = popups }
    #endif
    view.navigationDelegate = self
    view.wantsLayer = true
    view.layer?.masksToBounds = true
    if ui {
      #if !RUNE
      view.setValue(false, forKey: "drawsBackground")
      config.userContentController.add(self, name: "bark")
      #endif
    } else {
      // A single-page app can change its address without a new navigation delegate callback.
      address = view.observe(\.url, options: .new) { [weak self] view, _ in
        if let self, !view.isLoading, let url = view.url {
          emit("InPage", self.id, ["url": url.absoluteString])
        }
      }
      title = view.observe(\.title, options: .new) { [weak self] view, _ in
        if let self, let text = view.title { emit("Title", self.id, ["title": text]) }
      }
    }
  }
  func answerKey(_ serial: Int? = nil, _ value: String = "null") {
    guard serial == nil || serial == keySerial else { return }
    let reply = keyReply
    keyReply = nil
    reply?(value, nil)
  }
  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    let source = message.frameInfo.securityOrigin
    guard !ui, message.webView === view, message.frameInfo.isMainFrame,
      message.name == "securityKey", let request = message.body as? String,
      request.utf8.count <= 262144, source.protocol == "https", !source.host.isEmpty
    else { replyHandler("null", nil); return }
    let port = source.port == 0 || source.port == 443 ? "" : ":\(source.port)"
    let origin = "https://\(source.host)\(port)"
    if request.isEmpty {
      answerKey()
      replyHandler("null", nil)
    } else {
      guard keyReply == nil, view.window?.isKeyWindow == true, !view.isHiddenOrHasHiddenAncestor,
        let url = view.url, url.scheme == "https", url.host == source.host,
        (url.port ?? 443) == (source.port == 0 ? 443 : source.port)
      else { replyHandler("null", nil); return }
      keyReply = replyHandler
    }
    keySerial += 1
    emit("SecurityKey", id, ["serial": keySerial, "origin": origin, "request": request])
  }
  func dispose() {
    answerKey()
    view.configuration.userContentController.removeScriptMessageHandler(forName: "securityKey", contentWorld: .page)
    #if !RUNE
    view.configuration.userContentController.removeScriptMessageHandler(forName: "bark")
    #endif
    #if RUNE
      if !ui { popups.closeAll() }
    #endif
    view.navigationDelegate = nil
    view.stopLoading()
    #if EMBEDDED
    container.removeFromSuperview()
    #endif
    view.removeFromSuperview()
  }
  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    #if !RUNE
    guard ui, message.frameInfo.isMainFrame, message.webView === view,
      let url = message.frameInfo.request.url,
      url.scheme == "bark-ui", url.host == "app", url.path == "/index.html",
      let body = message.body as? Object, let channel = body["channel"] as? String,
      ["bark:ready", "bark:command"].contains(channel)
    else { return }
    emit("Message", id, ["channel": channel, "payload": body["payload"] ?? NSNull()])
    #endif
  }
  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url else {
      decisionHandler(.cancel)
      return
    }
    #if !RUNE
    if ui {
      decisionHandler(
        action.targetFrame?.isMainFrame == true && url.scheme == "bark-ui" && url.host == "app"
          && url.path == "/index.html" ? .allow : .cancel)
      return
    }
    #endif
    if !["https", "http", "about", "data", "blob"].contains(url.scheme ?? "") {
      decisionHandler(.cancel)
    } else if action.targetFrame == nil {
      #if RUNE
        decisionHandler(.allow)
      #else
      emit("Open", id, ["url": url.absoluteString])
      decisionHandler(.cancel)
      #endif
    } else {
      decisionHandler(.allow)
    }
  }
  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    answerKey()
    #if RUNE
      iconNavigation += 1
    #endif
    emit("Start", id)
  }
  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    answerKey()
    emit("Commit", id, ["url": webView.url?.absoluteString ?? ""])
  }
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    emit("Title", id, ["title": webView.title ?? ""])
    emit("Finish", id)
    #if RUNE
      // Resolve declared icons inside the website's own session. An isolated
      // world rasterizes a bounded PNG, respecting image/CORS restrictions.
      guard !ui, let url = webView.url, ["http", "https"].contains(url.scheme) else { return }
      let generation = iconNavigation
      webView.callAsyncJavaScript(
        """
        const link = document.querySelector('link[rel~="icon" i][href]')
        if (!link) return null
        const src = new URL(link.href)
        if (!['http:', 'https:', 'data:'].includes(src.protocol)) return null
        const icon = new Image()
        if (src.origin !== location.origin) icon.crossOrigin = 'anonymous'
        icon.src = src.href
        await icon.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 32
        canvas.getContext('2d').drawImage(icon, 0, 0, 32, 32)
        return canvas.toDataURL('image/png')
        """, arguments: [:], in: nil, in: .defaultClient
      ) { [weak self] result in
        guard let self, self.iconNavigation == generation, self.view.url == url,
          case .success(let value) = result, let icon = value as? String,
          icon.hasPrefix("data:image/png;base64,"), icon.utf8.count < 16384
        else { return }
        emit("Favicon", self.id, ["icon": icon])
      }
    #endif
  }
  func fail(_ error: Error) {
    if (error as NSError).code != NSURLErrorCancelled {
      emit("Failed", id, ["message": error.localizedDescription])
    }
  }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    fail(error)
  }
  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) { fail(error) }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { answerKey(); emit("Crash", id) }
}
var pages = [Int: Tab]()
final class Surface: NSView { override var isFlipped: Bool { true } }
final class Host: NSObject, NSWindowDelegate {
  #if RUNE
    var promotesOnZoom = false
  #endif
  let window: NSWindow
  let id: Int
  init(_ id: Int, _ cmd: Object) {
    self.id = id
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: cmd.number("width"), height: cmd.number("height")),
      styleMask: [.titled, .resizable, .closable, .miniaturizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    super.init()
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.minSize = NSSize(width: cmd.number("minWidth"), height: cmd.number("minHeight"))
    if cmd["fullScreenable"] as? Bool == false { window.collectionBehavior.insert(.fullScreenNone) }
    window.title = "Bark · WebKit"
    window.titleVisibility = .hidden
    window.titlebarAppearsTransparent = true
    window.contentView = Surface()
    window.center()
  }
  func windowShouldZoom(_ window: NSWindow, toFrame newFrame: NSRect) -> Bool {
    // Let Little Arc perform its own growth into a tab from the current frame.
    #if RUNE
      guard promotesOnZoom else { return true }
    #else
      guard let toolbar = window.contentView?.subviews.first as? WKWebView,
        let url = toolbar.url, url.scheme == "bark-ui",
        URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(
          URLQueryItem(name: "view", value: "little")) == true
      else { return true }
    #endif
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
  func windowDidEnterFullScreen(_ notification: Notification) {
    emit("FullScreen", id, ["value": true])
  }
  func windowDidExitFullScreen(_ notification: Notification) {
    emit("FullScreen", id, ["value": false])
  }
}
var windows = [Int: Host]()
extension Dictionary where Key == String, Value == Any {
  func number(_ key: String) -> CGFloat { CGFloat((self[key] as? NSNumber)?.doubleValue ?? 0) }
  var rect: NSRect {
    let r = self["rect"] as? Object ?? [:]
    return NSRect(
      x: r.number("x"), y: r.number("y"), width: r.number("width"), height: r.number("height"))
  }
}

// Retain the immutable pixels, not the WebKit view. A serial worker bounds
// concurrent encodes when several tabs are switched in quick succession.
private let snapshotQueue = DispatchQueue(label: "bark.snapshots", qos: .userInitiated)
private func encodedSnapshot(_ image: CGImage, jpeg: Bool) -> String? {
  let bytes = NSMutableData()
  let type = jpeg ? UTType.jpeg : UTType.png
  guard let destination = CGImageDestinationCreateWithData(bytes, type.identifier as CFString, 1, nil)
  else { return nil }
  CGImageDestinationAddImage(destination, image, nil)
  guard CGImageDestinationFinalize(destination) else { return nil }
  return bytes.base64EncodedString()
}

func apply(_ cmd: Object) {
  guard let op = cmd["op"] as? String, let id = cmd["id"] as? Int else { return }
  let window = windows[id]?.window
  let tab = pages[id]
  let view = tab?.view
  let value = cmd["value"] as? Bool ?? false
  let serial = cmd["serial"] as? Int ?? 0
  let profile = cmd["profile"] as? String
  switch op {
  case "window":
    let host = Host(id, cmd)
    windows[id] = host
    host.publishBounds()
  case "create":
    #if RUNE
    // A Rune shell surface must never create a WKWebView or install the web UI bridge.
    guard profile != nil else { return }
    #endif
    pages[id] = Tab(id, profile, cmd["store"] as? String, cmd["keyScript"] as? String)
    emit("Ready", id)
  case "securityKey": tab?.answerKey(serial, cmd["value"] as? String ?? "null")
  case "dispose": pages.removeValue(forKey: id)?.dispose()
  case "retire": if let profile { stores.removeValue(forKey: profile) }
  case "frame":
    if let window { window.setFrame(window.frameRect(forContentRect: cmd.rect), display: true) }
  case "bounds": view?.frame = cmd.rect
  case "stack":
    let order = (cmd["pages"] as? [Int] ?? []).compactMap { pages[$0]?.view }
    if let content = window?.contentView { content.subviews = order }
  case "visible": view?.isHidden = !value
  case "radius": view?.layer?.cornerRadius = cmd.number("value")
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
  case "focus": view?.window?.makeFirstResponder(view)
  case "zoom": view?.pageZoom = cmd.number("value")
  case "reload": view?.reload()
  #if !RUNE
  case "ui":
    guard let tab, tab.ui, let query = cmd["query"] as? [String: String],
      var route = URLComponents(string: "bark-ui://app/index.html")
    else { return }
    if !query.isEmpty {
      route.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
      route.percentEncodedQuery = route.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
    }
    if let url = route.url { tab.view.load(URLRequest(url: url)) }
  #endif
  case "navigate":
    guard let tab, !tab.ui, let raw = cmd["url"] as? String,
      let url = URL(string: raw)
    else {
      emit("Failed", id, ["message": "Invalid navigation"])
      return
    }
    // A sleeping tab can have a saved history that predates this native view.
    if let offset = cmd["offset"] as? Int, offset != 0,
      let item = tab.view.backForwardList.item(at: offset), item.url == url
    {
      tab.view.go(to: item)
    } else {
      tab.view.load(URLRequest(url: url))
    }
  #if !RUNE
  case "message":
    guard tab?.ui == true, let name = cmd["channel"] as? String,
      ["bark:state", "bark:history"].contains(name), let value = cmd["payload"]
    else { return }
    view?.callAsyncJavaScript(
      "window.receiveBark(channel,payload)", arguments: ["channel": name, "payload": value],
      in: nil, in: .page, completionHandler: nil)
  #endif
  case "script":
    guard let tab, let code = cmd["code"] as? String else {
      reply(serial, nil, invalid)
      return
    }
    let world = tab.scriptWorld(cmd["world"] as? Int)
    tab.view.evaluateJavaScript(code, in: nil, in: world) { result in
      switch result {
      case .success(let value): reply(serial, value)
      case .failure(let error): reply(serial, nil, error)
      }
    }
  case "capture":
    guard let view else {
      reply(serial, nil, invalid)
      return
    }
    let settings = WKSnapshotConfiguration()
    if let limit = cmd["maxWidth"] as? NSNumber, limit.doubleValue > 0 {
      // WebKit expects points. The engine's cap is in pixels and a small
      // page should never be enlarged just to take a tab snapshot.
      let scale = view.window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 1
      let width = min(view.bounds.width, floor(limit.doubleValue / scale))
      settings.snapshotWidth = NSNumber(value: max(1, width))
    }
    let jpeg = settings.snapshotWidth != nil
    view.takeSnapshot(with: settings) { image, error in
      guard let pixels = image?.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        reply(serial, nil, error)
        return
      }
      if ProcessInfo.processInfo.environment["BARK_TRIAL_SMOKE"] == "1" {
        FileHandle.standardError.write(Data("Snapshot \(pixels.width) x \(pixels.height) jpeg=\(jpeg)\n".utf8))
      }
      snapshotQueue.async {
        let data = encodedSnapshot(pixels, jpeg: jpeg)
        DispatchQueue.main.async { reply(serial, data, error) }
      }
    }
  case "clear":
    guard let profile else {
      reply(serial)
      return
    }
    let store = dataStore(profile, cmd["store"] as? String)
    let cache: Set<String> = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]
    let types =
      (cmd["cache"] as? Bool) == true
      ? cache : WKWebsiteDataStore.allWebsiteDataTypes().subtracting(cache)
    if let origin = cmd["origin"] as? String {
      guard let host = URL(string: origin)?.host else {
        reply(serial, nil, invalid)
        return
      }
      store.fetchDataRecords(ofTypes: types) { records in
        // A record is named for its site (`netflix.com`), which the host may be a subdomain of.
        let site = records.filter { host == $0.displayName || host.hasSuffix("." + $0.displayName) }
        store.removeData(ofTypes: types, for: site) {
          reply(serial)
        }
      }
    } else {
      store.removeData(ofTypes: types, modifiedSince: .distantPast) { reply(serial) }
    }
  case "cookies":
    guard let profile else {
      reply(serial, [Any]())
      return
    }
    dataStore(profile, cmd["store"] as? String).httpCookieStore.getAllCookies { cookies in
      reply(serial, cookies.map(cookieDetails))
    }
  case "setCookies":
    guard let profile, let list = cmd["cookies"] as? [[String: Any]] else {
      reply(serial)
      return
    }
    // One that does not convert fails the request, rather than reading as set.
    let cookies = list.compactMap(makeCookie)
    guard cookies.count == list.count else {
      reply(serial, nil, invalid)
      return
    }
    let jar = dataStore(profile, cmd["store"] as? String).httpCookieStore
    let group = DispatchGroup()
    for cookie in cookies {
      group.enter()
      jar.setCookie(cookie) { group.leave() }
    }
    group.notify(queue: .main) { reply(serial) }
  #if !RUNE
  case "resource":
    if let task = assets.requests.removeValue(forKey: id), let mime = cmd["mime"] as? String,
      let encoded = cmd["data"] as? String, let data = Data(base64Encoded: encoded)
    {
      assets.finish(task, data, mime)
    }
  #endif
  case "clipboard":
    if let text = cmd["value"] as? String {
      NSPasteboard.general.clearContents()
      NSPasteboard.general.setString(text, forType: .string)
    }
  case "find":
    let options = WKFindConfiguration()
    options.backwards = cmd["backwards"] as? Bool ?? false
    view?.find(cmd["text"] as? String ?? "", configuration: options) { result in
      emit("Found", id, ["found": result.matchFound, "request": cmd["request"] ?? 0])
    }
  case "print": view?.printOperation(with: .shared).run()
  default: break
  }
}
#if EMBEDDED
@_silgen_name("bark_emit")
func barkEmit(_ json: UnsafePointer<CChar>)

// Coordinates sent by Bark start at the top left. Leave hits outside the page to the
// Chromium siblings (including the sidebar) underneath this transparent container.
/// A Chromium view's place over a native surface, with its rounded corners.
struct Hole {
  let rect: NSRect
  let radius: CGFloat
  var path: CGPath {
    let radius = min(radius, rect.width / 2, rect.height / 2)
    return CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)
  }
}

final class WebSurface: NSView {
  override var isFlipped: Bool { true }
  /// Where Chromium views stacked above this one are. AppKit draws every native surface over
  /// Chromium's one compositor, so the surface is cut away there, and leaves their clicks to them.
  var holes: [Hole] = [] { didSet { cutHoles() } }
  override func hitTest(_ point: NSPoint) -> NSView? {
    let local = convert(point, from: superview)
    if holes.contains(where: { $0.path.contains(local) }) { return nil }
    let hit = super.hitTest(point)
    return hit === self ? nil : hit
  }
  override func layout() {
    super.layout()
    cutHoles()
  }
  private func cutHoles() {
    wantsLayer = true
    guard let layer else { return }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    if holes.isEmpty {
      layer.mask = nil
      return
    }
    let mask = layer.mask as? CAShapeLayer ?? CAShapeLayer()
    mask.frame = layer.bounds
    mask.fillRule = .evenOdd
    let path = CGMutablePath()
    path.addRect(layer.bounds)
    for hole in holes { path.addPath(hole.path) }
    mask.path = path
    layer.mask = mask
  }
}

@_cdecl("bark_apply")
public func barkApply(_ json: UnsafePointer<CChar>, _ pointer: UnsafeMutableRawPointer?) -> Int32 {
  guard let cmd = try? JSONSerialization.jsonObject(with: Data(bytes: json, count: strlen(json))) as? Object,
    let op = cmd["op"] as? String else { return 0 }
  if op == "assets", assetsRoot == nil, let path = cmd["path"] as? String {
    assetsRoot = URL(fileURLWithPath: path, isDirectory: true).resolvingSymlinksInPath()
    return 0
  }
  if op == "clickAt", let pointer, ProcessInfo.processInfo.environment["BARK_TRIAL_SMOKE"] == "1" {
    // Exercise AppKit hit testing, including transparent siblings, in the smoke window.
    let parent = Unmanaged<NSView>.fromOpaque(pointer).takeUnretainedValue()
    guard let window = parent.window else { return 0 }
    var point = NSPoint(x: parent.bounds.midX, y: parent.bounds.midY)
    if cmd["x"] != nil && cmd["y"] != nil {
      point.x = cmd.number("x")
      point.y = parent.isFlipped ? cmd.number("y") : parent.bounds.height - cmd.number("y")
    }
    let location = parent.convert(point, to: nil)
    // AppKit can suppress synthetic mouse events when another window covers the test.
    // Report the native target instead, so the test still verifies the view stack.
    if !window.occlusionState.contains(.visible),
      let hit = parent.hitTest(parent.convert(point, to: parent.superview)) {
      if let target = pages.values.first(where: { hit === $0.view || hit.isDescendant(of: $0.view) }) {
        return Int32(target.id)
      }
      if String(describing: type(of: hit)) == "RenderWidgetHostViewCocoa" { return 1 }
    }
    for type: NSEvent.EventType in [.leftMouseDown, .leftMouseUp] {
      if let event = NSEvent.mouseEvent(with: type, location: location, modifierFlags: [],
        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
        context: nil, eventNumber: 1, clickCount: 1, pressure: 1) {
        window.sendEvent(event)
      }
    }
    return 0
  }
  if op == "pressEscape", let pointer, ProcessInfo.processInfo.environment["BARK_TRIAL_SMOKE"] == "1" {
    // Exercise the key path from AppKit's first responder in the smoke window.
    let parent = Unmanaged<NSView>.fromOpaque(pointer).takeUnretainedValue()
    guard let window = parent.window else { return 0 }
    for type: NSEvent.EventType in [.keyDown, .keyUp] {
      if let event = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [],
        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
        context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false,
        keyCode: 53) {
        window.sendEvent(event)
      }
    }
    return 0
  }
  guard op == "stack" else { apply(cmd); return 0 }
  guard let pointer, let order = cmd["pages"] as? [Int] else { return 0 }
  let parent = Unmanaged<NSView>.fromOpaque(pointer).takeUnretainedValue()
  let surfaces = order.compactMap { pages[$0]?.container }
  for case let surface as WebSurface in parent.subviews where !surfaces.contains(surface) {
    surface.removeFromSuperview()
  }
  // The overlay parks below the sidebar when closed. Hide it there because AppKit
  // draws every native web surface over Electron's shared compositor.
  let holes = cmd["holes"] as? [[[Double]]] ?? []
  for (index, id) in order.enumerated() {
    guard let tab = pages[id] else { continue }
    let surface = tab.container
    surface.isHidden = tab.ui && index == 0
    surface.frame = parent.bounds
    surface.autoresizingMask = [.width, .height]
    surface.holes = (index < holes.count ? holes[index] : []).compactMap { hole in
      hole.count == 5
        ? Hole(rect: NSRect(x: hole[0], y: hole[1], width: hole[2], height: hole[3]), radius: hole[4])
        : nil
    }
    parent.addSubview(surface, positioned: .above, relativeTo: nil)
  }
  return 0
}
#endif
