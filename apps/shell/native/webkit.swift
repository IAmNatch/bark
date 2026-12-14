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
  #if RUNE
    /// The keyboard arriving in the page, by a click or by Tab, so the pane of a split it is in
    /// becomes the focused one (`PageEvent.Focused`).
    var focused: (() -> Void)?
    override func becomeFirstResponder() -> Bool {
      let became = super.becomeFirstResponder()
      if became { focused?() }
      return became
    }
    /// WebKit's menu for what was pressed, about to open: Bark's link items go in (`LinkMenu`).
    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
      super.willOpenMenu(menu, with: event)
      LinkMenu.shared.customise(menu)
    }
    /// The page came on screen, where what it waited to say can be shown (`PageDialogs`).
    var shown: (() -> Void)?
    override func viewDidMoveToWindow() {
      super.viewDidMoveToWindow()
      shown?()
    }
    override func viewDidUnhide() {
      super.viewDidUnhide()
      shown?()
    }
  #endif
}

/// Where a page is in WebKit's own Back and Forward, as the shell was last told.
///
/// WebKit moves along its list without being asked: a swipe, the page's `history.back()`, a
/// `pushState`. Each time the page is somewhere new, `step` says how it got there from where it was,
/// in terms that hold whatever the shell's own list has that WebKit's lacks (a tab woken with a
/// saved history).
final class Trail {
  private var items = [WKBackForwardListItem]()
  private var position = -1
  private var address: URL?

  /// How the list moved since it was last read, as an event's fields: `Push` for a new entry after
  /// the one it was on, `Replace` for one in that entry's place, `Move` `by` so many entries along
  /// those there were. `nil` when it is where it was.
  func step(_ list: WKBackForwardList) -> Object? {
    guard let current = list.currentItem else { return nil }
    let back = list.backList
    let was = (items, position, address)
    items = back + [current] + list.forwardList
    position = back.count
    address = current.url
    if let at = was.0.firstIndex(where: { $0 === current }) {
      if at != was.1 { return ["entry": "Move", "by": at - was.1] }
      return current.url == was.2 ? nil : ["entry": "Replace"]
    }
    // The entry it was on, now just behind this one, was pushed past. Asked first: a list WebKit
    // keeps full (100 entries) drops its oldest for a new one, which leaves as many behind it.
    if was.1 >= 0, was.1 < was.0.count, back.last === was.0[was.1] { return ["entry": "Push"] }
    // An entry WebKit put where the last one was (`location.replace`) leaves as many behind it.
    return ["entry": was.1 >= 0 && back.count == was.1 ? "Replace" : "Push"]
  }
}

final class Tab: NSObject, WKNavigationDelegate, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
  let id: Int
  let ui: Bool
  #if RUNE
    lazy var popups = PagePopups(id)
    var iconNavigation = 0
    let host = PageState()
  #endif
  private let trail = Trail()
  /// A new document is on its way and has not committed: until it does, what changes is its doing,
  /// not the shown page moving within itself.
  private var provisional = false
  /// The shell sent the page along its list (`travel`), and WebKit has yet to say whether that is
  /// a new document or a move within this one.
  private var travelling = false
  private var loading: NSKeyValueObservation?
  /// How far the load the shell was told of (`Start`) is: it hears the end of every one.
  private enum Load { case none, started, committed }
  private var load = Load.none
  private var watchingSound = false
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
      #if RUNE
        // Without it a video's full screen button, and `requestFullscreen`, do nothing.
        config.preferences.isElementFullscreenEnabled = true
        if config.applicationNameForUserAgent?.contains("Safari/") != true {
          config.applicationNameForUserAgent = safariToken
        }
      #endif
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
      #if RUNE
        // Two fingers swiped go Back and Forward, and pinched or double-tapped zoom, as in Safari.
        page.allowsBackForwardNavigationGestures = true
        page.allowsMagnification = true
        // Bark has no developer tools of its own here: Safari's Develop menu can open a page's.
        if #available(macOS 13.3, *) { page.isInspectable = true }
      #endif
      if let keyScript {
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "securityKey")
        config.userContentController.addUserScript(
          WKUserScript(source: keyScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
      }
      // Escape closes what Bark lays over the page (Peek, a permission prompt), as it does over Chromium's.
      page.keyDown = { [weak self] event in
        if let self, event.keyCode == 53 { emit("KeyDown", self.id, ["key": "Escape"]) }
      }
      #if RUNE
        page.focused = { [weak self] in
          if let self { emit("Focus", self.id) }
        }
        page.shown = { [weak self] in self?.popups.dialogs.advance() }
        watchFullscreen()
      #endif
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
      setDrawsBackground(view, false)
      config.userContentController.add(self, name: "bark")
      #endif
    } else {
      // A page moves within its document (`pushState`, a fragment, Back to either) with no word to
      // the navigation delegate: only its address, and its place in the list, say so.
      address = view.observe(\.url, options: .new) { [weak self] view, _ in
        guard let self, !self.provisional, !self.travelling else { return }
        // A page that is not loading moved within itself. One that is may be a new document just
        // starting, whose address WebKit shows before it tells the delegate, in the same turn.
        if !view.isLoading {
          self.movedWithin()
          return
        }
        DispatchQueue.main.async { [weak self] in
          if let self, !self.provisional, !self.travelling { self.movedWithin() }
        }
      }
      loading = view.observe(\.isLoading, options: .new) { [weak self] view, _ in
        guard let self, !view.isLoading else { return }
        // A move along the list that the shell asked for and no document followed has ended
        // within the page once WebKit is done with it. One that went nowhere was stopped.
        if self.travelling {
          self.travelling = false
          if !self.provisional && !self.movedWithin() { self.stopped() }
        }
        // WebKit is done before it tells the delegate, in the same turn. Asked after that turn, a
        // load nobody ended is one WebKit will say no more of: a page back from its cache as it
        // was left mid-load never finishes, and a load that was stopped is not said to have failed.
        DispatchQueue.main.async { [weak self] in
          guard let self, !self.view.isLoading, !self.provisional else { return }
          if self.load == .committed { self.finished() } else if self.load == .started { self.stopped() }
        }
      }
      // WebKit empties the title as the next document commits, before it says that it has: that is
      // not the page being left losing its name.
      title = view.observe(\.title, options: .new) { [weak self] view, _ in
        if let self, !self.provisional, let text = view.title {
          emit("Title", self.id, ["title": text])
        }
      }
      watchSound()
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
      #if RUNE
        // A certificate the person chose to go past must never let its site ask for a credential.
        if certificateFailed(source.host, source.port) { replyHandler("null", nil); return }
      #endif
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
      if !ui {
        popups.closeAll()
        keepPage(id, view)
      }
      host.watching = nil
      forgetQuestions(of: id)
    #endif
    unwatchSound()
    loading = nil
    address = nil
    title = nil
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
    #if RUNE
      if action.targetFrame?.isMainFrame == true {
        host.navigating = siteKey(url.host ?? "", url.port, secure: url.scheme != "http")
      }
      if let policy = pagePolicy(id, webView, action) {
        decisionHandler(policy)
        return
      }
    #endif
    if !["https", "http", "about", "data", "blob"].contains(url.scheme ?? "") {
      decisionHandler(.cancel)
    } else if action.shouldPerformDownload {
      // A link with the `download` attribute: its file is kept, whatever it is.
      decisionHandler(.download)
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
  /// Tells the shell where the page is now, if it moved within its document. Whether it had.
  @discardableResult
  private func movedWithin() -> Bool {
    guard var moved = trail.step(view.backForwardList),
      let url = view.backForwardList.currentItem?.url
    else { return false }
    moved["url"] = url.absoluteString
    emit("InPage", id, moved)
    return true
  }
  /// The shell hears that the load it waits for was stopped, with nothing to show for it.
  private func stopped() {
    load = .none
    emit(
      "Failed", id,
      ["message": "Stopped", "domain": NSURLErrorDomain, "code": NSURLErrorCancelled])
  }
  /// The page has loaded: once for each load, whether or not WebKit said so itself.
  private func finished() {
    load = .none
    if let title = view.title, !title.isEmpty { emit("Title", id, ["title": title]) }
    emit("Finish", id)
    #if RUNE
      if !ui { resolveIcon() }
    #endif
  }
  /// Goes to an entry of WebKit's own list. Whether that is a new document is WebKit's to say.
  func travel(to item: WKBackForwardListItem) {
    travelling = true
    view.go(to: item)
  }
  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    answerKey()
    provisional = true
    travelling = false
    load = .started
    #if RUNE
      iconNavigation += 1
    #endif
    emit("Start", id)
  }
  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    answerKey()
    provisional = false
    // The same entry again is the page loaded again.
    var committed: Object =
      ui ? [:] : trail.step(webView.backForwardList) ?? ["entry": "Move", "by": 0]
    committed["url"] = webView.url?.absoluteString ?? ""
    load = .committed
    emit("Commit", id, committed)
  }
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished() }
  func fail(_ error: Error) {
    provisional = false
    let failure = error as NSError
    // A load that was stopped is often one the next has taken the place of: whether anything is
    // left to say of it is known once WebKit has settled (`loading`).
    if failure.code != NSURLErrorCancelled {
      load = .none
      // The domain and code say which failure it is, where the message is only for reading.
      emit(
        "Failed", id,
        ["message": error.localizedDescription, "domain": failure.domain, "code": failure.code])
    }
  }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    fail(error)
  }
  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) { fail(error) }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    answerKey()
    provisional = false
    travelling = false
    load = .none
    #if RUNE
      popups.dialogs.dismiss()
    #endif
    emit("Crash", id)
  }
}
var pages = [Int: Tab]()

// MARK: - Names WebKit keeps to itself
//
// What follows has no public API in the macOS SDK (checked against 26 and 27), so it is done as every
// WebKit browser does it, by a private name. RISK: WebKit may rename or drop any of them in a system
// update. Each is asked for (`responds(to:)`) before it is used and left alone where it is gone, so
// the cost is the feature and never a crash. `docs/engines.md` lists them all.

/// Whether the view paints a sheet of its own under the page (`_setDrawsBackground:`, as the key
/// `drawsBackground`). Without it a page that paints no background stays white.
func setDrawsBackground(_ view: WKWebView, _ draws: Bool) {
  guard view.responds(to: NSSelectorFromString("_setDrawsBackground:")) else { return }
  view.setValue(draws, forKey: "drawsBackground")
}

// A page's sound (`_setPageMuted:`, `_mediaMutedState`, `_isPlayingAudio`). Without them the page
// plays whatever the tab says, and reads as silent.

private let playingKey = "_isPlayingAudio"
extension Tab {
  func watchSound() {
    guard view.responds(to: NSSelectorFromString(playingKey)) else { return }
    view.addObserver(self, forKeyPath: playingKey, options: .new, context: nil)
    watchingSound = true
  }
  func unwatchSound() {
    if watchingSound { view.removeObserver(self, forKeyPath: playingKey) }
    watchingSound = false
  }
  override func observeValue(
    forKeyPath keyPath: String?, of object: Any?, change: [NSKeyValueChangeKey: Any]?,
    context: UnsafeMutableRawPointer?
  ) {
    guard keyPath == playingKey, let playing = change?[.newKey] as? Bool else { return }
    emit("Audio", id, ["audible": playing])
  }
  func setMuted(_ muted: Bool) {
    let setter = NSSelectorFromString("_setPageMuted:")
    guard view.responds(to: setter), view.responds(to: NSSelectorFromString("_mediaMutedState")),
      let method = view.method(for: setter)
    else { return }
    // The first bit is the page's sound. Its camera and its screen sharing keep theirs.
    let others = (view.value(forKey: "_mediaMutedState") as? UInt ?? 0) & ~1
    typealias Setter = @convention(c) (AnyObject, Selector, UInt) -> Void
    unsafeBitCast(method, to: Setter.self)(view, setter, muted ? others | 1 : others)
  }
}

// MARK: - Find
//
// WebKit says only whether the text is on the page. How often, and which match it stopped on, is
// counted here from the page's own text the way WebKit searches it: what is shown, a word run
// through inline elements, the text in fields, and the page's frames after the page. It is a second
// reading of the page, so where it cannot place WebKit's match among its own it gives no count at
// all rather than a wrong one.

private let matchCount = """
  const squash = (value) => value.replace(/\\s+/g, " ").toLowerCase()
  const needle = squash(text)
  if (!needle.trim()) return null
  const inline = new Set("A ABBR B BDI BDO BIG CITE CODE DEL DFN EM FONT I INS KBD LABEL MARK NOBR Q S SAMP SMALL SPAN STRIKE STRONG SUB SUP TIME TT U VAR".split(" "))
  const typed = new Set(["text", "search", "url", "tel", "email", "number"])
  const visible = (element) =>
    element.checkVisibility
      ? element.checkVisibility({ visibilityProperty: true })
      : element.getClientRects().length > 0
  const count = (hay) => {
    let found = 0
    for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) found++
    return found
  }
  let budget = 4000000
  const scan = (doc) => {
    if (!doc.body) return { total: 0, active: 0 }
    const selection = doc.getSelection()
    const range =
      selection.rangeCount && squash(selection.toString()) === needle ? selection.getRangeAt(0) : null
    const start = range && range.startContainer
    const field = start && start.nodeType === 1 ? start.childNodes[range.startOffset] : null
    const shown = new Map()
    const isShown = (element) => {
      let answer = shown.get(element)
      if (answer === undefined) {
        answer = !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE|OPTION|TEXTAREA)$/.test(element.tagName) && visible(element)
        shown.set(element, answer)
      }
      return answer
    }
    let all = "", before = -1, block = null
    const frames = []
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let parent = node.parentElement
      if (!parent || !isShown(parent)) continue
      if (node.nodeType === 1) {
        const tag = node.tagName
        if (tag === "IFRAME" || tag === "FRAME") frames.push(node)
        if ((tag !== "TEXTAREA" && !(tag === "INPUT" && typed.has(node.type))) || !visible(node)) continue
        all += "\\u0001"
        block = node
        if (node === field) before = all.length + (node.selectionStart || 0)
        all += node.value
      } else {
        while (parent.parentElement && inline.has(parent.tagName)) parent = parent.parentElement
        if (parent !== block) all += "\\u0001"
        block = parent
        if (node === start) before = all.length + range.startOffset
        all += node.data
      }
      if (all.length > budget) return null
    }
    budget -= all.length
    let total = count(squash(all))
    let active = before < 0 ? 0 : count(squash(all.slice(0, before))) + 1
    for (const frame of frames) {
      let inner = null
      try { inner = frame.contentDocument } catch {}
      if (!inner) continue
      const within = scan(inner)
      if (!within) return null
      if (within.active) active = total + within.active
      total += within.total
    }
    return { total, active }
  }
  const found = scan(document)
  return found && found.active >= 1 && found.active <= found.total ? [found.total, found.active] : null
  """

// MARK: - Downloads
//
// A link to a file, an answer sent as an attachment or of a kind the page cannot show, and a download
// the shell asks for itself each become a `WKDownload`. It waits for the shell to say where it goes
// (`downloadTo`), then says what arrived until it ends (`portable/downloads.ts` is the other side).

/// One download: WebKit's while it arrives, or what picks it up again while it is paused.
final class Transfer {
  let id: Int
  /// The store it is in, where a pause picks it up again.
  let store: WKWebsiteDataStore
  /// The page it came from, or none for one the shell started.
  let page: Int?
  var download: WKDownload?
  /// WebKit's question of where it goes, until the shell answers it.
  var place: ((URL?) -> Void)?
  var destination: URL?
  /// What the shell last asked for. WebKit follows as it can (`Transfers.settle`).
  var paused = false
  var resumeData: Data?
  var watching: NSKeyValueObservation?
  var reported: CFTimeInterval = 0
  init(_ id: Int, _ store: WKWebsiteDataStore, _ page: Int?) {
    self.id = id
    self.store = store
    self.page = page
  }
}

/// Whether what the server answered with is a file to keep rather than a page to show: one sent as
/// an attachment, or of a kind WebKit cannot show.
func keptAsFile(_ response: WKNavigationResponse) -> Bool {
  if !response.canShowMIMEType { return true }
  guard let http = response.response as? HTTPURLResponse,
    let disposition = http.value(forHTTPHeaderField: "Content-Disposition")
  else { return false }
  return disposition.trimmingCharacters(in: .whitespaces).lowercased().hasPrefix("attachment")
}

/// A view out of sight in a profile's store, for the downloads no page carries: the shell's own, and
/// one picked up after a pause, whose page may be gone.
///
/// It goes to the address as a tab would and keeps what answers as a file, so the site is its own
/// first party and gets its cookies: WebKit sends none with a download started outside a navigation.
/// A second address would stop one still on its way to becoming a download, so they take turns.
final class Carrier: NSObject, WKNavigationDelegate {
  private(set) var view: WKWebView
  private let store: WKWebsiteDataStore
  private var waiting = [URL]()
  private var address: URL?
  private var navigation: WKNavigation?
  private static func blank(_ store: WKWebsiteDataStore) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = store
    return WKWebView(frame: .zero, configuration: config)
  }
  init(_ store: WKWebsiteDataStore) {
    self.store = store
    view = Carrier.blank(store)
    super.init()
    view.navigationDelegate = self
  }
  /// Starts over with a view that has shown nothing. From a page WebKit moves the next address to
  /// another process, and drops the download it becomes there.
  private func renew() {
    view.navigationDelegate = nil
    view = Carrier.blank(store)
    view.navigationDelegate = self
  }
  func download(_ url: URL) {
    waiting.append(url)
    advance()
  }
  private func advance() {
    guard address == nil, !waiting.isEmpty else { return }
    let url = waiting.removeFirst()
    address = url
    // Only what a server sends can be asked for again: a page's `blob:` went with the page.
    guard ["http", "https"].contains(url.scheme ?? "") else {
      refused("This address can’t be downloaded again.")
      return
    }
    navigation = view.load(URLRequest(url: url))
  }
  private func settled() {
    address = nil
    navigation = nil
    advance()
  }
  /// The address gave no file: the shell hears of a download that was cut off at once.
  private func refused(_ message: String) {
    if let address { transfers.refused(address, in: store, message) }
    settled()
  }
  func webView(
    _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
    decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
  ) {
    // A server's page about what went wrong is not the file that was asked for.
    if let status = (response.response as? HTTPURLResponse)?.statusCode, status >= 400 {
      decisionHandler(.cancel)
      refused(HTTPURLResponse.localizedString(forStatusCode: status).capitalized)
    } else {
      decisionHandler(.download)
    }
  }
  func webView(
    _ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload
  ) {
    transfers.adopt(download, from: webView, page: nil)
    settled()
  }
  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    // WebKit says so of the load that is becoming a download too ("Frame load interrupted", 102).
    let failure = error as NSError
    let becameDownload = failure.domain == "WebKitErrorDomain" && failure.code == 102
    if navigation === self.navigation, !becameDownload { refused(error.localizedDescription) }
  }
  // WebKit showed a page of its own in place of an answer (a port it does not talk to), or the
  // view's process went: either way no file is coming, and the next address must not wait on it.
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    guard navigation === self.navigation else { return }
    renew()
    refused("The server sent no file.")
  }
  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    guard navigation === self.navigation else { return }
    renew()
    refused(error.localizedDescription)
  }
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    renew()
    if address != nil { refused("The download could not start.") }
  }
}

final class Transfers: NSObject, WKDownloadDelegate {
  private var next = 0
  private var byId = [Int: Transfer]()
  private var byDownload = [ObjectIdentifier: Transfer]()
  private var carriers = [ObjectIdentifier: Carrier]()

  private func carrier(_ store: WKWebsiteDataStore) -> Carrier {
    let key = ObjectIdentifier(store)
    if let carrier = carriers[key] { return carrier }
    let carrier = Carrier(store)
    carriers[key] = carrier
    return carrier
  }

  /// The profile's store is let go: nothing more is downloaded in it.
  func retire(_ store: WKWebsiteDataStore) { carriers[ObjectIdentifier(store)] = nil }

  /// Takes a download WebKit started in `view`: a page's, a popup's or a carrier's.
  func adopt(_ download: WKDownload, from view: WKWebView, page: Int?) {
    next += 1
    let transfer = Transfer(next, view.configuration.websiteDataStore, page)
    byId[next] = transfer
    attach(download, to: transfer)
  }

  /// A download the shell asked for that never began: it hears that it started, and was cut off.
  func refused(_ url: URL, in store: WKWebsiteDataStore, _ message: String) {
    guard let profile = stores.first(where: { $0.value === store })?.key else { return }
    next += 1
    let name = url.lastPathComponent
    emit(
      "Download", next,
      ["profile": profile, "name": name.isEmpty || name == "/" ? "download" : name,
       "url": url.absoluteString])
    emit("DownloadDone", next, ["state": "Interrupted", "message": message])
  }

  private func attach(_ download: WKDownload, to transfer: Transfer) {
    transfer.download = download
    byDownload[ObjectIdentifier(download)] = transfer
    download.delegate = self
  }

  private func detach(_ transfer: Transfer) {
    transfer.watching = nil
    if let download = transfer.download { byDownload[ObjectIdentifier(download)] = nil }
    transfer.download = nil
  }

  private func end(_ transfer: Transfer, _ state: String, _ message: String? = nil) {
    detach(transfer)
    byId[transfer.id] = nil
    var fields: Object = ["state": state]
    if let message { fields["message"] = message }
    emit("DownloadDone", transfer.id, fields)
  }

  private func report(_ transfer: Transfer) {
    guard let progress = transfer.download?.progress else { return }
    emit(
      "DownloadProgress", transfer.id,
      ["received": progress.completedUnitCount, "total": max(0, progress.totalUnitCount)])
  }

  /// Says what arrived as it arrives, at most ten times a second.
  private func watch(_ transfer: Transfer) {
    guard let progress = transfer.download?.progress else { return }
    transfer.watching = progress.observe(\.completedUnitCount) { [weak self, weak transfer] _, _ in
      // Foundation says so on whichever thread the bytes arrived on.
      DispatchQueue.main.async {
        guard let self, let transfer, self.byId[transfer.id] === transfer else { return }
        let now = CACurrentMediaTime()
        guard now - transfer.reported >= 0.1 else { return }
        transfer.reported = now
        self.report(transfer)
      }
    }
  }

  /// Brings WebKit to what the shell last asked for. WebKit has no pause: it lets go of the download
  /// and hands back what picks it up again, and both take a moment in which the shell may ask anew.
  private func settle(_ transfer: Transfer) {
    if transfer.paused {
      guard let download = transfer.download, transfer.place == nil else { return }
      detach(transfer)
      download.cancel { [weak self] data in
        guard let self, self.byId[transfer.id] === transfer else { return }
        guard let data else {
          self.end(transfer, "Interrupted", "This download can’t be resumed.")
          return
        }
        transfer.resumeData = data
        self.settle(transfer)
      }
    } else if let data = transfer.resumeData {
      transfer.resumeData = nil
      carrier(transfer.store).view.resumeDownload(fromResumeData: data) { [weak self] download in
        guard let self, self.byId[transfer.id] === transfer else {
          download.cancel { _ in }
          return
        }
        self.attach(download, to: transfer)
        self.watch(transfer)
        self.settle(transfer)
      }
    }
  }

  /// What the shell says of a download; any other command is not this one's.
  func command(_ op: String, _ cmd: Object) {
    if op == "download" {
      guard let profile = cmd["profile"] as? String,
        let url = (cmd["url"] as? String).flatMap({ URL(string: $0) })
      else { return }
      carrier(dataStore(profile, cmd["store"] as? String)).download(url)
      return
    }
    guard let transfer = byId[cmd["download"] as? Int ?? 0] else { return }
    switch op {
    case "downloadTo":
      guard let place = transfer.place, let path = cmd["path"] as? String else { return }
      let destination = URL(fileURLWithPath: path)
      transfer.place = nil
      transfer.destination = destination
      place(destination)
      watch(transfer)
    case "downloadPause":
      transfer.paused = true
      settle(transfer)
    case "downloadResume":
      transfer.paused = false
      settle(transfer)
    case "downloadCancel":
      if let place = transfer.place {
        transfer.place = nil
        place(nil)
        end(transfer, "Cancelled")
      } else if let download = transfer.download {
        detach(transfer)
        // Its file is the shell's to take away once WebKit has let go of it.
        download.cancel { [weak self] _ in self?.end(transfer, "Cancelled") }
      } else {
        end(transfer, "Cancelled")
      }
    default: break
    }
  }

  func download(
    _ download: WKDownload, decideDestinationUsing response: URLResponse,
    suggestedFilename: String, completionHandler: @escaping (URL?) -> Void
  ) {
    guard let transfer = byDownload[ObjectIdentifier(download)] else {
      completionHandler(nil)
      return
    }
    // One picked up after a pause goes on where it was.
    if let destination = transfer.destination {
      completionHandler(destination)
      return
    }
    // A profile that closed meanwhile keeps nothing.
    guard let profile = stores.first(where: { $0.value === transfer.store })?.key else {
      detach(transfer)
      byId[transfer.id] = nil
      completionHandler(nil)
      return
    }
    transfer.place = completionHandler
    var fields: Object = [
      "profile": profile, "name": suggestedFilename,
      "url": (response.url ?? download.originalRequest?.url)?.absoluteString ?? "",
    ]
    if let page = transfer.page { fields["page"] = page }
    if response.expectedContentLength > 0 { fields["total"] = response.expectedContentLength }
    emit("Download", transfer.id, fields)
  }

  func downloadDidFinish(_ download: WKDownload) {
    guard let transfer = byDownload[ObjectIdentifier(download)] else { return }
    report(transfer)
    end(transfer, "Completed")
  }

  // What WebKit hands back to pick a failed download up again is not kept: the shell's Retry
  // downloads it again from the start, under a name of its own.
  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    guard let transfer = byDownload[ObjectIdentifier(download)] else { return }
    let cancelled = (error as NSError).code == NSURLErrorCancelled
    end(transfer, cancelled ? "Cancelled" : "Interrupted", error.localizedDescription)
  }
}
let transfers = Transfers()

extension Tab {
  func webView(
    _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
    decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
  ) {
    decisionHandler(!ui && keptAsFile(response) ? .download : .allow)
  }
  func webView(
    _ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
  ) { transfers.adopt(download, from: webView, page: id) }
  func webView(
    _ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload
  ) { transfers.adopt(download, from: webView, page: id) }
  /// "Download Linked File" and "Download Image" in WebKit's own menu. WebKit names no public
  /// method for them, and without this one their download has nobody to say where it goes.
  @objc(_webView:contextMenuDidCreateDownload:)
  func contextMenu(_ webView: WKWebView, didCreate download: WKDownload) {
    transfers.adopt(download, from: webView, page: id)
  }
}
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
  case "retire":
    if let profile, let store = stores.removeValue(forKey: profile) { transfers.retire(store) }
  case "frame":
    if let window { window.setFrame(window.frameRect(forContentRect: cmd.rect), display: true) }
  case "bounds":
    #if RUNE
      if let tab, tab.holds(frame: cmd.rect) { return }
    #endif
    view?.frame = cmd.rect
  case "stack":
    let order = (cmd["pages"] as? [Int] ?? []).compactMap { pages[$0]?.view }
    if let content = window?.contentView { content.subviews = order }
  case "visible": view?.isHidden = !value
  case "radius":
    #if RUNE
      if let tab, tab.holds(radius: cmd.number("value")) { return }
    #endif
    view?.layer?.cornerRadius = cmd.number("value")
  case "mute": tab?.setMuted(value)
  #if RUNE
  case "background": if let color = cmd["value"] as? String { tab?.setBackground(color) }
  case "popup":
    if let tab, let url = (cmd["url"] as? String).flatMap({ URL(string: $0) }) {
      tab.popups.open(url, beside: tab.view)
    }
  case "credentials", "trust", "external": _ = answerPage(op, cmd)
  case "testClick": tab?.testClick(cmd)
  #endif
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
  case "reload":
    if cmd["fromOrigin"] as? Bool == true { view?.reloadFromOrigin() } else { view?.reload() }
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
    #if RUNE
      // A page that slept, or closed and is back: as it was, where WebKit kept that.
      if let kept = cmd["state"] as? String, restorePage(kept, to: url, in: tab.view) { return }
    #endif
    // A sleeping tab can have a saved history that predates this native view.
    if let offset = cmd["offset"] as? Int, offset != 0,
      let item = tab.view.backForwardList.item(at: offset), item.url == url
    {
      tab.travel(to: item)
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
    let text = cmd["text"] as? String ?? ""
    var found: Object = ["found": false, "request": cmd["request"] ?? 0]
    view?.find(text, configuration: options) { result in
      found["found"] = result.matchFound
      guard result.matchFound, let view = pages[id]?.view else { return emit("Found", id, found) }
      view.callAsyncJavaScript(matchCount, arguments: ["text": text], in: nil, in: .defaultClient) {
        counted in
        if case .success(let value) = counted, let pair = value as? [Int], pair.count == 2 {
          found["matches"] = pair[0]
          found["active"] = pair[1]
        }
        emit("Found", id, found)
      }
    }
  case "stopFind":
    // WebKit marks the match it found as the page's selection, and marks nothing else: ending a
    // search leaves that selected, as Chrome does, and clearing one takes the selection away.
    if cmd["clear"] as? Bool == true {
      view?.evaluateJavaScript("getSelection().removeAllRanges()", in: nil, in: .defaultClient) { _ in }
    }
  case "print":
    // WebKit's print view has no size of its own and prints blank pages without one, and its
    // operation only ends when it is run as a sheet: a page is drawn in another process.
    guard let view, let window = view.window else { return }
    let operation = view.printOperation(with: NSPrintInfo.shared)
    operation.view?.frame = view.bounds
    operation.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
  default: transfers.command(op, cmd)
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
