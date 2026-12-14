import AppKit
import CryptoKit
import WebKit

// What a page asks of the browser around it beside showing itself: a link that opens elsewhere or in
// another app, signing in, a certificate that is not trusted, full screen, and its menu. The shell
// answers each (`portable/platform.ts`); a page's own tab and the windows it opened ask alike.

/// What the Rune host keeps of a page beside WebKit's own state.
final class PageState {
  /// The site (`host:port`) the page itself is going to, which tells its own certificate from that of
  /// something it loads.
  var navigating: String?
  /// WebKit has the view in a window of its own, for an element shown full screen.
  var fullscreen = false
  var watching: NSKeyValueObservation?
  /// Where the shell put the page while it was full screen, for when it is back.
  var frame: NSRect?
  var radius: CGFloat = 0
  /// The window the page was last laid out in.
  var window: Int?
  /// The `view-source:` address the shell sent the page to, which only it may go to.
  var source: URL?
  /// The folder of the web page on disk the shell opened in the page, which its links may stay in.
  var files: URL?
}

private let smokeRun = ProcessInfo.processInfo.environment["BARK_TRIAL_SMOKE"] == "1"

/// A site as a certificate or a sign-in names it: the port only when it is not the scheme's own.
private func site(_ host: String, _ port: Int, secure: Bool = true) -> String {
  port == 0 || port == (secure ? 443 : 80) ? host : "\(host):\(port)"
}

// MARK: - Identity

/// What follows WebKit's own name in a page's user agent, as Safari has it. A WKWebView says only
/// `AppleWebKit/605.1.15 (KHTML, like Gecko)`, which sites read as no browser they know: some refuse
/// to sign in, and some serve a page for a phone or for nothing at all.
let safariToken: String = {
  let system = ProcessInfo.processInfo.operatingSystemVersion
  // Safari's version on this system, or the one that shipped with it: 18 with macOS 15, and the
  // system's own number since they were made the same.
  let shipped =
    system.majorVersion >= 26
    ? "\(system.majorVersion).\(system.minorVersion)" : "\(system.majorVersion + 3).0"
  let installed = Bundle(path: "/Applications/Safari.app")?
    .object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String
  let version = installed.flatMap { $0.range(of: #"^\d+(\.\d+){0,2}$"#, options: .regularExpression) == nil ? nil : $0 }
  return "Version/\(version ?? shipped) Safari/605.1.15"
}()

// MARK: - Icon

/// The addresses a page's icon may be at, the likeliest first: what it declares, the one nearest the
/// size the sidebar draws before the others, then the icon it made for a home screen, then
/// `/favicon.ico`, where a site that declares none keeps one.
private let iconCandidates = """
  const wanted = 32
  const size = (link) => {
    const sizes = (link.getAttribute('sizes') || '').toLowerCase()
    if (sizes === 'any') return wanted
    return Math.max(0, ...sizes.split(/\\s+/).map((each) => parseInt(each, 10) || 0))
  }
  const rank = (link) => {
    const touch = !/(^|\\s)icon(\\s|$)/i.test(link.rel)
    const across = size(link)
    return (touch ? 4000 : 0) + (across === 0 ? 1000 : across >= wanted ? across - wanted : 2000 - across)
  }
  const links = [...document.querySelectorAll(
    'link[rel~="icon" i][href], link[rel~="apple-touch-icon" i][href], link[rel~="apple-touch-icon-precomposed" i][href]'
  )].map((link, index) => ({ link, index })).sort((a, b) => rank(a.link) - rank(b.link) || a.index - b.index)
  const found = []
  for (const { link } of links) {
    let src = null
    try { src = new URL(link.href, document.baseURI) } catch {}
    if (src && ['http:', 'https:', 'data:'].includes(src.protocol) && !found.includes(src.href)) found.push(src.href)
  }
  if (/^https?:$/.test(location.protocol)) found.push(location.origin + '/favicon.ico')
  return found.slice(0, 5)
  """

/// Each icon address already fetched, as the picture the sidebar draws, or `nil` for one that gave
/// none. Forgotten whole once it is large: a site's icon is asked for again on its next page.
private var fetchedIcons = [String: String?]()

/// The longest icon read, how long one is waited for, and the largest picture decoded, each way.
private let iconLimit = 2_000_000
private let iconWait: TimeInterval = 10
private let iconSide = 4096
/// The longest drawing (SVG) read: ImageIO does not read one, so AppKit draws it whole.
private let iconVectorLimit = 256 << 10

/// Icons fetched apart from every profile: no cookies go with one, nothing of it is kept on disk,
/// and an answer that is not a picture, or is too long, is dropped as it arrives.
private final class IconLoads: NSObject, URLSessionDataDelegate {
  private struct Load {
    let done: (String?) -> Void
    var data = Data()
  }
  /// Read and written on the session's own queue only.
  private var loads = [Int: Load]()

  /// Fetches `url`, answering on the main thread with its picture or `nil`.
  func fetch(_ url: URL, _ done: @escaping (String?) -> Void) {
    var request = URLRequest(url: url)
    request.httpShouldHandleCookies = false
    let task = session.dataTask(with: request)
    session.delegateQueue.addOperation {
      self.loads[task.taskIdentifier] = Load(done: done)
      task.resume()
    }
  }
  func urlSession(
    _ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void
  ) {
    let ok = (response as? HTTPURLResponse).map { (200..<300).contains($0.statusCode) } ?? false
    completionHandler(ok && response.expectedContentLength <= Int64(iconLimit) ? .allow : .cancel)
  }
  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    guard var load = loads[dataTask.taskIdentifier] else { return }
    // A length the server did not say, or lied about.
    if load.data.count + data.count > iconLimit {
      load.data = Data()
      loads[dataTask.taskIdentifier] = load
      dataTask.cancel()
      return
    }
    load.data.append(data)
    loads[dataTask.taskIdentifier] = load
  }
  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    guard let load = loads.removeValue(forKey: task.taskIdentifier) else { return }
    let picture = error == nil ? iconPicture(load.data) : nil
    DispatchQueue.main.async { load.done(picture) }
  }
  /// A redirect stays on the web.
  func urlSession(
    _ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    let scheme = request.url?.scheme?.lowercased()
    completionHandler(scheme == "http" || scheme == "https" ? request : nil)
  }

  lazy var session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieAcceptPolicy = .never
    config.httpShouldSetCookies = false
    config.urlCache = nil
    config.timeoutIntervalForRequest = iconWait
    config.timeoutIntervalForResource = iconWait
    let queue = OperationQueue()
    queue.maxConcurrentOperationCount = 1
    return URLSession(configuration: config, delegate: self, delegateQueue: queue)
  }()
}
private let iconLoads = IconLoads()

/// A 32 pixel PNG `data:` address of what `draw` puts in a 32 pixel square.
private func iconPng(_ draw: (CGContext) -> Void) -> String? {
  guard let space = CGColorSpace(name: CGColorSpace.sRGB),
    let context = CGContext(
      data: nil, width: 32, height: 32, bitsPerComponent: 8, bytesPerRow: 0, space: space,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
  else { return nil }
  context.interpolationQuality = .high
  draw(context)
  guard let image = context.makeImage(),
    let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]),
    png.count < 24_000
  else { return nil }
  return "data:image/png;base64," + png.base64EncodedString()
}

/// The image as a 32 pixel PNG `data:` address, or `nil` if it is no image. Off the main thread:
/// a picture is decoded only at the size drawn, and only when it says it is no larger than
/// `iconSide` each way, so a page cannot name an icon that costs more than an icon.
private func iconPicture(_ data: Data) -> String? {
  let unread = [kCGImageSourceShouldCache: false] as CFDictionary
  if let source = CGImageSourceCreateWithData(data as CFData, unread), CGImageSourceGetType(source) != nil {
    // The frame nearest the size drawn, and no larger than allowed: an `.ico` holds several.
    var best: (index: Int, side: Int)?
    for index in 0..<min(CGImageSourceGetCount(source), 16) {
      guard
        let properties = CGImageSourceCopyPropertiesAtIndex(source, index, unread) as? [CFString: Any],
        let width = properties[kCGImagePropertyPixelWidth] as? Int,
        let height = properties[kCGImagePropertyPixelHeight] as? Int,
        width > 0, height > 0, width <= iconSide, height <= iconSide
      else { continue }
      let side = max(width, height)
      let rank = { (side: Int) in side >= 32 ? side - 32 : 10_000 - side }
      if best.map({ rank(side) < rank($0.side) }) ?? true { best = (index, side) }
    }
    guard let best else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: false,
      kCGImageSourceThumbnailMaxPixelSize: 32,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, best.index, options as CFDictionary)
    else { return nil }
    return iconPng { $0.draw(image, in: CGRect(x: 0, y: 0, width: 32, height: 32)) }
  }
  // A drawing (SVG), which only AppKit reads: a short one, and only what starts as markup.
  guard data.count <= iconVectorLimit,
    data.first(where: { !($0 == 0x20 || (0x09...0x0d).contains($0)) }) == UInt8(ascii: "<"),
    let image = NSImage(data: data), image.isValid
  else { return nil }
  return iconPng { context in
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: false)
    NSGraphicsContext.current?.imageInterpolation = .high
    image.draw(in: NSRect(x: 0, y: 0, width: 32, height: 32), from: .zero, operation: .copy, fraction: 1)
    NSGraphicsContext.restoreGraphicsState()
  }
}

/// The bytes a `data:` address holds. Read here and not through `URL`: a page's address may hold a
/// bare space or quote, and `URL(string:)` then escapes the whole of it again, `%` signs included.
private func dataBytes(_ address: String) -> Data? {
  guard let comma = address.firstIndex(of: ",") else { return nil }
  let head = address[address.index(address.startIndex, offsetBy: 5)..<comma].lowercased()
  var bytes = [UInt8]()
  var rest = address.utf8[address.index(after: comma)...].makeIterator()
  let hex = { (byte: UInt8?) in byte.flatMap { UInt8(String(UnicodeScalar($0)), radix: 16) } }
  while let byte = rest.next() {
    guard byte == UInt8(ascii: "%") else {
      bytes.append(byte)
      continue
    }
    guard let high = hex(rest.next()), let low = hex(rest.next()) else { return nil }
    bytes.append(high << 4 | low)
  }
  guard head.hasSuffix(";base64") else { return Data(bytes) }
  return Data(base64Encoded: Data(bytes), options: .ignoreUnknownCharacters)
}

/// The first of `candidates` that is an image, as the sidebar draws it; `nil` when none is.
private func fetchIcon(_ candidates: [String], _ done: @escaping (String?) -> Void) {
  guard let first = candidates.first else { return done(nil) }
  let rest = Array(candidates.dropFirst())
  if let known = fetchedIcons[first] {
    if let known { return done(known) }
    return fetchIcon(rest, done)
  }
  let settle = { (picture: String?) in
    if fetchedIcons.count > 400 { fetchedIcons.removeAll() }
    fetchedIcons[first] = .some(picture)
    if let picture { done(picture) } else { fetchIcon(rest, done) }
  }
  // A `data:` address is its own bytes, decoded off the main thread as a fetched icon is.
  if first.lowercased().hasPrefix("data:") {
    DispatchQueue.global(qos: .utility).async {
      let picture = dataBytes(first).flatMap(iconPicture)
      DispatchQueue.main.async { settle(picture) }
    }
    return
  }
  guard let url = URL(string: first), ["http", "https"].contains(url.scheme?.lowercased() ?? "")
  else { return settle(nil) }
  iconLoads.fetch(url, settle)
}

extension Tab {
  /// Finds the loaded page's icon and tells the shell: the picture, or none for a page without
  /// one, so a tab never keeps the icon of the site it left. The page only says where its icon
  /// is; fetching it here reads an icon on another site's server too, which the page may not.
  func resolveIcon() {
    guard let url = view.url, ["http", "https"].contains(url.scheme) else { return }
    let generation = iconNavigation
    view.callAsyncJavaScript(iconCandidates, arguments: [:], in: nil, in: .defaultClient) {
      [weak self] result in
      guard let self, self.iconNavigation == generation, case .success(let value) = result,
        let candidates = value as? [String]
      else { return }
      fetchIcon(candidates.filter { $0.utf8.count <= 65536 }) { [weak self] picture in
        guard let self, self.iconNavigation == generation, self.view.url?.host == url.host
        else { return }
        emit("Favicon", self.id, ["icon": picture ?? ""])
      }
    }
  }
}

// MARK: - Pages kept as they close

/// What the last pages to close were, by the page's id: WebKit's own account of each
/// (`interactionState`: its Back and Forward, and the scroll and form of each entry), for a tab that
/// sleeps and wakes or is closed and brought back. In memory only, and only so many: a page not kept
/// loads afresh at its address.
private var keptPages = [String: (state: Any, url: URL?)]()
private var keptOrder = [String]()
private let keptLimit = 64

func keepPage(_ id: Int, _ view: WKWebView) {
  guard let current = view.backForwardList.currentItem, let state = view.interactionState else { return }
  let key = String(id)
  keptPages[key] = (state, current.url)
  keptOrder.append(key)
  while keptOrder.count > keptLimit { keptPages[keptOrder.removeFirst()] = nil }
}

/// Puts the page `kept` names in `view`, if it is still kept and was at `url`. Whether it did.
func restorePage(_ kept: String, to url: URL, in view: WKWebView) -> Bool {
  guard let page = keptPages.removeValue(forKey: kept) else { return false }
  keptOrder.removeAll { $0 == kept }
  // A page kept at another address is not put in: its Back and Forward would stay under the load
  // that goes there instead.
  guard page.url == url else { return false }
  view.interactionState = page.state
  // WebKit takes only a state it can read, and then goes to the entry the page was on.
  return view.backForwardList.currentItem?.url == url
}

// MARK: - Links

/// Where a link opens when it was pressed with a modifier or the middle button, as in Chrome: ⌘ or
/// the middle button a tab behind this one, with ⇧ a tab in front, and ⇧ alone a window. `nil` is a
/// plain press.
func linkDisposition(_ action: WKNavigationAction) -> String? {
  let flags = action.modifierFlags
  // WebKit gives the middle button as 4, a mask, and AppKit numbers it 2. A link is only ever
  // activated by the left or the middle button, so either is the middle one here.
  let middle = action.buttonNumber == 4 || action.buttonNumber == 2
  if flags.contains(.command) || middle {
    return flags.contains(.shift) ? "ForegroundTab" : "BackgroundTab"
  }
  return flags.contains(.shift) ? "NewWindow" : nil
}

private let webSchemes: Set<String> = ["https", "http", "about", "data", "blob"]

/// Whether a person's press or key began `action`, where WebKit says: `nil` where it does not. Its
/// name is WebKit's own (`docs/engines.md`), asked for first so a system without it costs only
/// this check.
func userInitiated(_ action: WKNavigationAction) -> Bool? {
  guard action.responds(to: NSSelectorFromString("_isUserInitiated")) else { return nil }
  return action.value(forKey: "_isUserInitiated") as? Bool
}

/// When each page last opened a link elsewhere, the latest last. However they were pressed, a few
/// a second is as fast as anyone opens links: more is the page, and is dropped.
private var recentOpens = [Int: [CFTimeInterval]]()
private let opensAllowed = 6
private let opensWindow: CFTimeInterval = 2

private func mayOpen(_ id: Int) -> Bool {
  let now = CACurrentMediaTime()
  var times = (recentOpens[id] ?? []).filter { now - $0 < opensWindow }
  defer { recentOpens[id] = times }
  guard times.count < opensAllowed else { return false }
  times.append(now)
  return true
}

/// What a page's navigation comes to before WebKit's own answer, or `nil` to leave it to WebKit: a
/// link for another app is asked about and a link pressed for a tab or a window opens there, the
/// page staying where it is either way.
func pagePolicy(_ id: Int, _ view: WKWebView, _ action: WKNavigationAction) -> WKNavigationActionPolicy? {
  guard let url = action.request.url else { return .cancel }
  if let host = pages[id]?.host, shellOpened(url, host, action) { return .allow }
  if !webSchemes.contains(url.scheme?.lowercased() ?? "") {
    askToOpenElsewhere(id, view, url, action)
    return .cancel
  }
  // A link whose file is to be kept is kept, however it was pressed. A click the page's script
  // made, modifiers and all, is no press of a person's: it goes where the page sends it.
  if action.navigationType == .linkActivated, action.targetFrame != nil,
    !action.shouldPerformDownload, userInitiated(action) != false,
    let disposition = linkDisposition(action)
  {
    if mayOpen(id) { emit("Open", id, ["url": url.absoluteString, "disposition": disposition]) }
    return .cancel
  }
  return nil
}

// MARK: - Pages only the shell opens

/// Whether `url` is a page the shell itself sent this page to that WebKit would not show otherwise: the
/// `view-source:` page it asked for, loaded again or gone back to, or a web page in the folder on disk it
/// opened (a file another app handed Bark). No page can send itself to either.
private func shellOpened(_ url: URL, _ host: PageState, _ action: WKNavigationAction) -> Bool {
  guard action.targetFrame?.isMainFrame == true else { return false }
  if url.scheme?.lowercased() == "view-source" {
    return url == host.source || [.reload, .backForward].contains(action.navigationType)
  }
  guard url.isFileURL, let folder = host.files else { return false }
  return url.standardizedFileURL.path.hasPrefix(folder.standardizedFileURL.path + "/")
}

extension Tab {
  /// Readies the page for an address the shell sends it to. Whether the load was started here: a web
  /// page on disk is read from its folder, which WebKit must be given leave to read.
  func loadsItself(_ url: URL) -> Bool {
    if url.scheme?.lowercased() == "view-source" { host.source = url }
    guard url.isFileURL else { return false }
    let folder = url.deletingLastPathComponent()
    host.files = folder
    view.loadFileURL(url, allowingReadAccessTo: folder)
    return true
  }
}

// MARK: - Links for other apps

private var lastQuestion = 0
private var externals = [Int: (page: Int, url: URL)]()
/// When each page's last question about another app was answered. Until a few seconds after, the
/// page asks no other: a page that asks again as soon as it hears no would ask forever.
private var externalAnswered = [Int: CFTimeInterval]()
private let externalQuiet: CFTimeInterval = 3

/// A link another app opens (`mailto:`, `tel:`, an app's own scheme). The shell decides, asking the
/// person as it does of Chromium's pages; the link opened is the one kept here, never one sent back.
private func askToOpenElsewhere(_ id: Int, _ view: WKWebView, _ url: URL, _ action: WKNavigationAction) {
  // A link nothing opens goes nowhere, and one question at a time is enough of any page. An
  // embedded page asks only when a person pressed something in it.
  let mainFrame = action.targetFrame?.isMainFrame ?? true
  guard mainFrame || userInitiated(action) != false,
    CACurrentMediaTime() - (externalAnswered[id] ?? -.infinity) >= externalQuiet,
    let app = NSWorkspace.shared.urlForApplication(toOpen: url),
    !externals.values.contains(where: { $0.page == id })
  else { return }
  lastQuestion += 1
  externals[lastQuestion] = (id, url)
  // The header says a navigation always has the frame it came from. Some have none.
  let source = (action.value(forKey: "sourceFrame") as? WKFrameInfo)?.request.url ?? view.url
  emit(
    "External", id,
    [
      "serial": lastQuestion, "url": url.absoluteString,
      "app": FileManager.default.displayName(atPath: app.path),
      "source": source?.absoluteString ?? "",
      "mainFrame": mainFrame,
    ])
}

// MARK: - Signing in, and certificates

private typealias Answer = (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
private var signIns = [Int: (page: Int, answer: Answer)]()
private var trusts = [Int: (page: Int, trust: SecTrust, answer: Answer)]()
/// The sites (`host:port`) whose certificate failed since Bark started. One of them is not secure
/// even once the person chose to visit it, so it is never given a security key (`Tab`).
private var distrusted = Set<String>()

func certificateFailed(_ host: String, _ port: Int) -> Bool {
  distrusted.contains("\(host):\(port == 0 ? 443 : port)")
}

private func fingerprint(_ trust: SecTrust) -> String {
  guard let chain = SecTrustCopyCertificateChain(trust) as? [SecCertificate], let leaf = chain.first
  else { return "" }
  return "sha256/" + Data(SHA256.hash(data: SecCertificateCopyData(leaf) as Data)).base64EncodedString()
}

/// A site as `host:port` with the scheme's own port filled in, as `Tab` keeps `navigating`.
func siteKey(_ host: String, _ port: Int?, secure: Bool) -> String {
  "\(host.lowercased()):\(port.flatMap { $0 == 0 ? nil : $0 } ?? (secure ? 443 : 80))"
}

/// Whether `space` is the site of the page itself, where it is going or where it is, rather than
/// that of something it loads.
private func pageOwns(_ space: URLProtectionSpace, _ view: WKWebView, _ navigating: String?) -> Bool {
  let key = siteKey(space.host, space.port, secure: space.protocol != "http")
  let shown = view.url.map { siteKey($0.host ?? "", $0.port, secure: $0.scheme != "http") }
  return navigating == key || shown == key
}

/// A server's challenge to a page's load. A name and password is asked of the shell, and so is a
/// certificate the system does not trust; everything else is the system's to answer.
func answerChallenge(
  _ id: Int, _ view: WKWebView, _ challenge: URLAuthenticationChallenge, navigating: String?,
  _ answer: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
) {
  let space = challenge.protectionSpace
  switch space.authenticationMethod {
  case NSURLAuthenticationMethodHTTPBasic, NSURLAuthenticationMethodHTTPDigest,
    NSURLAuthenticationMethodNTLM:
    // Only the page's own site, or a proxy everything goes through, asks a person to sign in:
    // something another site's page loads goes on without, as a browser blocks its prompt.
    guard space.isProxy() || pageOwns(space, view, navigating) else {
      return answer(.performDefaultHandling, nil)
    }
    lastQuestion += 1
    signIns[lastQuestion] = (id, answer)
    emit(
      "SignIn", id,
      [
        "serial": lastQuestion,
        "host": space.isProxy()
          ? "\(space.host):\(space.port)"
          : site(space.host, space.port, secure: space.protocol != "http"),
        "realm": space.realm ?? "", "proxy": space.isProxy(),
      ])
  case NSURLAuthenticationMethodServerTrust:
    guard let trust = space.serverTrust else { return answer(.performDefaultHandling, nil) }
    let key = "\(space.host):\(space.port == 0 ? 443 : space.port)"
    let own = pageOwns(space, view, navigating)
    // Checking a certificate can wait on the network.
    DispatchQueue.global(qos: .userInitiated).async { [weak view] in
      var failure: CFError?
      let trusted = SecTrustEvaluateWithError(trust, &failure)
      let print = trusted ? "" : fingerprint(trust)
      DispatchQueue.main.async {
        // The page closed meanwhile: nothing is left to ask, and its questions are already
        // forgotten (`forgetQuestions`), so this one is not kept.
        guard view != nil, pages[id] != nil else { return answer(.cancelAuthenticationChallenge, nil) }
        if trusted { return answer(.performDefaultHandling, nil) }
        if own { distrusted.insert(key) }
        lastQuestion += 1
        trusts[lastQuestion] = (id, trust, answer)
        emit(
          "Certificate", id,
          [
            "serial": lastQuestion, "url": "https://\(site(space.host, space.port))/",
            "error": failure.map { CFErrorCopyDescription($0) as String } ?? "Not trusted",
            "code": failure.map { CFErrorGetCode($0) } ?? 0,
            "fingerprint": print, "mainFrame": own,
          ])
      }
    }
  default: answer(.performDefaultHandling, nil)
  }
}

/// The shell's answers. Whether it handled `op`.
func answerPage(_ op: String, _ cmd: Object) -> Bool {
  let serial = cmd["serial"] as? Int ?? 0
  let allowed = cmd["value"] as? Bool ?? false
  switch op {
  case "credentials":
    guard let asked = signIns.removeValue(forKey: serial) else { return true }
    if let name = cmd["username"] as? String, let password = cmd["password"] as? String {
      // Kept for the session, as a browser does, and never in the keychain.
      asked.answer(.useCredential, URLCredential(user: name, password: password, persistence: .forSession))
    } else {
      // Nobody signs in: the load goes on without, to the server's own page for that.
      asked.answer(.performDefaultHandling, nil)
    }
  case "trust":
    guard let asked = trusts.removeValue(forKey: serial) else { return true }
    if allowed {
      SecTrustSetExceptions(asked.trust, SecTrustCopyExceptions(asked.trust))
      asked.answer(.useCredential, URLCredential(trust: asked.trust))
    } else {
      // Refused, the load fails as it would have, with the certificate's own error.
      asked.answer(.performDefaultHandling, nil)
    }
  case "external":
    guard let asked = externals.removeValue(forKey: serial) else { return true }
    externalAnswered[asked.page] = CACurrentMediaTime()
    if allowed { NSWorkspace.shared.open(asked.url) }
  case "permission":
    permissionAsks.removeValue(forKey: serial)?.decide(allowed)
  default: return false
  }
  return true
}

/// The page is gone: what it waited on is answered as refused, since WebKit must hear an answer.
func forgetQuestions(of id: Int) {
  for (serial, asked) in signIns where asked.page == id {
    signIns[serial] = nil
    asked.answer(.cancelAuthenticationChallenge, nil)
  }
  for (serial, asked) in trusts where asked.page == id {
    trusts[serial] = nil
    asked.answer(.cancelAuthenticationChallenge, nil)
  }
  for (serial, asked) in permissionAsks where asked.page == id {
    permissionAsks[serial] = nil
    asked.decide(false)
  }
  externals = externals.filter { $0.value.page != id }
  externalAnswered[id] = nil
  recentOpens[id] = nil
}

extension Tab {
  func webView(
    _ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
  ) {
    if ui { return completionHandler(.performDefaultHandling, nil) }
    answerChallenge(id, webView, challenge, navigating: host.navigating, completionHandler)
  }
}

// MARK: - Site permissions

/// A page's question about the camera, the microphone or the location, until the shell answers it.
private var permissionAsks = [Int: (page: Int, decide: (Bool) -> Void)]()

/// What the app must say it uses each for (its `Info.plist`), without which macOS refuses it to Bark
/// whatever the person answers: a bare executable says nothing, so nobody is asked.
private let usageDescriptions: [String: [String]] = [
  "Camera": ["NSCameraUsageDescription"],
  "Microphone": ["NSMicrophoneUsageDescription"],
  "Location": ["NSLocationWhenInUseUsageDescription", "NSLocationUsageDescription"],
]

private func described(_ permission: String) -> Bool {
  (usageDescriptions[permission] ?? []).contains {
    Bundle.main.object(forInfoDictionaryKey: $0) is String
  }
}

/// The origin a frame's request comes from, as the site controls name a site.
private func originOf(_ origin: WKSecurityOrigin) -> String {
  guard !origin.host.isEmpty else { return "" }
  let secure = origin.protocol != "http"
  let port = origin.port == 0 || origin.port == (secure ? 443 : 80) ? "" : ":\(origin.port)"
  return "\(origin.protocol)://\(origin.host)\(port)"
}

/// Asks the shell whether the page `id` (or a window it opened) may have `permissions`, which the site's
/// settings answer or its tab's prompt (`portable/questions.ts`). `decide` hears exactly once.
func askPermission(
  _ id: Int, _ permissions: [String], _ origin: WKSecurityOrigin, _ frame: WKFrameInfo,
  _ decide: @escaping (Bool) -> Void
) {
  guard pages[id] != nil, !permissions.isEmpty, permissions.allSatisfy(described) else {
    return decide(false)
  }
  lastQuestion += 1
  permissionAsks[lastQuestion] = (id, decide)
  emit(
    "Permission", id,
    [
      "serial": lastQuestion, "permissions": permissions, "source": originOf(origin),
      "mainFrame": frame.isMainFrame,
    ])
}

// MARK: - Preferences WebKit keeps to itself

/// Sets a switch of WebKit's preferences that it names no public property for, where it still has it.
private func setPreference(_ preferences: WKPreferences, _ setter: String, _ on: Bool) {
  let selector = NSSelectorFromString(setter)
  guard preferences.responds(to: selector), let method = preferences.method(for: selector) else {
    return
  }
  typealias Setter = @convention(c) (AnyObject, Selector, Bool) -> Void
  unsafeBitCast(method, to: Setter.self)(preferences, selector, on)
}

/// A page's preferences beside the public ones: WebKit's inspector from the page's menu ("Inspect
/// Element"), and a video's Picture in Picture, which WebKit leaves off in a view of an app's own.
/// Protected media plays through FairPlay with WebKit's own defaults, the legacy API included.
func pagePreferences(_ preferences: WKPreferences) {
  setPreference(preferences, "_setDeveloperExtrasEnabled:", true)
  setPreference(preferences, "_setAllowsPictureInPictureMediaPlayback:", true)
}

// MARK: - The inspector

extension Tab {
  /// Shows WebKit's inspector for the page, in the window, as "Inspect Element" does. WebKit names no
  /// public way to, so where its own (`_inspector`) is gone the person is told where Safari has it.
  func openInspector() {
    let show = NSSelectorFromString("show")
    if view.responds(to: NSSelectorFromString("_inspector")),
      let inspector = view.value(forKey: "_inspector") as? NSObject, inspector.responds(to: show)
    {
      inspector.perform(show)
      return
    }
    guard let window = view.window else { return }
    let alert = NSAlert()
    alert.messageText = "Inspect this page from Safari"
    alert.informativeText =
      "In Safari, turn on Show features for web developers in Settings ▸ Advanced, then choose this page under Develop ▸ \(Foundation.Host.current().localizedName ?? "this Mac") ▸ Bark."
    alert.beginSheetModal(for: window, completionHandler: nil)
  }
}

// MARK: - Page source

/// The longest page whose source is shown, and how long it is waited for.
private let sourceLimit = 16 << 20
private let sourceWait: TimeInterval = 30

/// `view-source:` pages: the page at the address fetched again, as the profile's pages would with its
/// cookies, and shown as its text with each line numbered, as Chromium shows it. Nothing in it runs.
final class SourcePages: NSObject, WKURLSchemeHandler {
  private var running = Set<ObjectIdentifier>()
  private lazy var session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpCookieAcceptPolicy = .never
    config.httpShouldSetCookies = false
    config.timeoutIntervalForRequest = sourceWait
    config.timeoutIntervalForResource = sourceWait
    return URLSession(configuration: config)
  }()

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    guard let address = task.request.url, let page = sourceAddress(address) else {
      task.didFailWithError(invalid)
      return
    }
    let key = ObjectIdentifier(task)
    running.insert(key)
    webView.configuration.websiteDataStore.httpCookieStore.getAllCookies { [weak self] cookies in
      guard let self else { return }
      var request = URLRequest(url: page)
      request.httpShouldHandleCookies = false
      for (field, value) in HTTPCookie.requestHeaderFields(with: cookies.filter { sends($0, to: page) }) {
        request.setValue(value, forHTTPHeaderField: field)
      }
      request.setValue(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) \(safariToken)",
        forHTTPHeaderField: "User-Agent")
      self.session.dataTask(with: request) { data, response, error in
        DispatchQueue.main.async {
          guard self.running.remove(key) != nil else { return }
          if let error { return task.didFailWithError(error) }
          guard let data, data.count <= sourceLimit else { return task.didFailWithError(invalid) }
          let text = sourceText(data, response?.textEncodingName)
          let body = Data(sourcePage(page.absoluteString, text).utf8)
          task.didReceive(
            URLResponse(
              url: address, mimeType: "text/html", expectedContentLength: body.count,
              textEncodingName: "utf-8"))
          task.didReceive(body)
          task.didFinish()
        }
      }.resume()
    }
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
    running.remove(ObjectIdentifier(task))
  }
}
let sourcePages = SourcePages()

/// The web address a `view-source:` address shows the source of; only one on the web.
private func sourceAddress(_ address: URL) -> URL? {
  let text = address.absoluteString
  guard text.lowercased().hasPrefix("view-source:"),
    let page = URL(string: String(text.dropFirst("view-source:".count))),
    ["http", "https"].contains(page.scheme?.lowercased() ?? "")
  else { return nil }
  return page
}

/// Whether the profile's pages would send `cookie` with a request for `url`.
private func sends(_ cookie: HTTPCookie, to url: URL) -> Bool {
  guard let host = url.host?.lowercased() else { return false }
  if let expires = cookie.expiresDate, expires < Date() { return false }
  if cookie.isSecure && url.scheme?.lowercased() != "https" { return false }
  let domain = cookie.domain.lowercased()
  let matches =
    domain.hasPrefix(".")
    ? host == domain.dropFirst() || host.hasSuffix(domain) : host == domain
  let path = url.path.isEmpty ? "/" : url.path
  return matches && (path == cookie.path || path.hasPrefix(cookie.path.hasSuffix("/") ? cookie.path : cookie.path + "/"))
}

/// The page's bytes as text, in the encoding its server named, or UTF-8 and then Latin-1.
private func sourceText(_ data: Data, _ encoding: String?) -> String {
  if let name = encoding {
    let found = CFStringConvertIANACharSetNameToEncoding(name as CFString)
    if found != kCFStringEncodingInvalidId,
      let text = String(data: data, encoding: String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(found)))
    {
      return text
    }
  }
  return String(data: data, encoding: .utf8) ?? String(decoding: data, as: UTF8.self)
}

/// The source as a page: each line numbered, wrapped, in the system's light or dark.
private func sourcePage(_ address: String, _ text: String) -> String {
  func escaped(_ value: String) -> String {
    value.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
  }
  let lines = text.split(separator: "\n", omittingEmptySubsequences: false).map {
    "<li>\(escaped(String($0.hasSuffix("\r") ? $0.dropLast() : $0)))</li>"
  }
  return """
    <!doctype html><html><head><meta charset="utf-8">\
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">\
    <meta name="color-scheme" content="light dark"><title>view-source:\(escaped(address))</title>\
    <style>body{margin:0;font:12px/1.5 ui-monospace,Menlo,monospace}\
    ol{margin:0;padding:8px 16px 8px 6em}li{white-space:pre-wrap;overflow-wrap:anywhere;padding-left:1em}\
    li::marker{color:GrayText;font-size:11px}</style></head><body><ol>\(lines.joined())</ol></body></html>
    """
}

// MARK: - Dialogs

/// A page's `alert`, `confirm` and `prompt`: sheets over the page's window, one at a time for a
/// page and the windows it opened, and only while the page is on screen. Each is answered exactly
/// once, however it ends, since WebKit keeps the page's script waiting on it.
final class PageDialogs {
  private struct Dialog {
    let view: WKWebView
    let alert: NSAlert
    /// Whether the first button was pressed, as the page hears it.
    let done: (Bool) -> Void
  }
  private var waiting = [Dialog]()
  private var showing: Dialog?
  /// How many dialogs the page asked for one after another, and when the last of them ended. A
  /// page past `burst` of them, each asked within `pause` of the last, is answered at once without
  /// a sheet until it pauses, as browsers stop a page "creating additional dialogs": a page that
  /// asks again whenever it is answered would otherwise hold the window.
  private var streak = 0
  private var lastEnded: CFTimeInterval = -.infinity
  private let burst = 3
  private let pause: CFTimeInterval = 3

  /// "example.com says", as browsers title what a page says, so it does not read as Bark's own.
  private static func title(_ frame: WKFrameInfo) -> String {
    let origin = frame.securityOrigin
    if origin.host.isEmpty { return "This page says" }
    let who = site(origin.host, origin.port, secure: origin.protocol != "http")
    return frame.isMainFrame ? "\(who) says" : "An embedded page at \(who) says"
  }

  func ask(
    _ view: WKWebView, _ frame: WKFrameInfo, _ message: String, buttons: [String],
    field: NSTextField? = nil, _ done: @escaping (Bool) -> Void
  ) {
    let now = CACurrentMediaTime()
    let pressing = showing != nil || !waiting.isEmpty || now - lastEnded < pause
    streak = pressing ? streak + 1 : 1
    if streak > burst {
      // Dismissed as a person would: an alert is done, a question is "Cancel", a prompt is `null`.
      lastEnded = now
      return done(false)
    }
    let alert = NSAlert()
    alert.messageText = PageDialogs.title(frame)
    // A page can say as much as it likes. The sheet's buttons have to stay on screen.
    alert.informativeText = message.count > 1200 ? String(message.prefix(1200)) + "…" : message
    for button in buttons { alert.addButton(withTitle: button) }
    if let field {
      alert.accessoryView = field
      alert.window.initialFirstResponder = field
    }
    waiting.append(Dialog(view: view, alert: alert, done: done))
    advance()
  }

  /// Shows the next one whose page is on screen. A page out of sight waits until it is shown.
  func advance() {
    guard showing == nil,
      let index = waiting.firstIndex(where: {
        $0.view.window != nil && !$0.view.isHiddenOrHasHiddenAncestor
      }), let window = waiting[index].view.window
    else { return }
    let dialog = waiting.remove(at: index)
    showing = dialog
    dialog.alert.beginSheetModal(for: window) { [weak self] response in
      self?.showing = nil
      self?.lastEnded = CACurrentMediaTime()
      dialog.done(response == .alertFirstButtonReturn)
      self?.advance()
    }
    // A smoke run has nobody to press the button.
    if smokeRun {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak window] in
        window?.endSheet(dialog.alert.window, returnCode: .alertFirstButtonReturn)
      }
    }
  }

  /// The page is gone, or its process is: nothing is left to hear an answer but WebKit.
  func dismiss() {
    let unseen = waiting
    waiting = []
    for dialog in unseen { dialog.done(false) }
    if let showing { showing.alert.window.sheetParent?.endSheet(showing.alert.window, returnCode: .cancel) }
  }
}

// MARK: - Full screen

/// Where each window's pages were last stacked, kept while one of them is full screen.
private var heldStacks = [Int: Object]()

extension Tab {
  /// WebKit shows an element full screen (a video's button, `requestFullscreen`) in a window of its
  /// own, leaving a placeholder where the page was. Until it is back the page is left as WebKit has
  /// it: moving it, rounding it or restacking its window would pull it out from under WebKit.
  func watchFullscreen() {
    host.watching = view.observe(\.fullscreenState, options: .new) { [weak self] view, _ in
      guard let self else { return }
      let full = view.fullscreenState != .notInFullscreen
      if full == self.host.fullscreen { return }
      self.host.fullscreen = full
      if full {
        view.layer?.cornerRadius = 0
        return
      }
      view.layer?.cornerRadius = self.host.radius
      if let frame = self.host.frame { view.frame = frame }
      self.host.frame = nil
      guard let window = self.host.window, let stack = heldStacks.removeValue(forKey: window),
        let data = try? JSONSerialization.data(withJSONObject: stack),
        let json = String(data: data, encoding: .utf8)
      else { return }
      json.withCString(command)
    }
  }

  /// Whether the page's place waits for it to leave full screen.
  func holds(frame: NSRect) -> Bool {
    if host.fullscreen { host.frame = frame }
    return host.fullscreen
  }

  func holds(radius: CGFloat) -> Bool {
    host.radius = radius
    return host.fullscreen
  }
}

/// WebKit's pages in Rune's windows (`PageViewProvider`): the views of `webkit.swift`'s tabs, which take
/// its commands (`apply`).
struct WebKitPages: PageViewProvider {
  func view(_ id: Int) -> NSView? { pages[id]?.view }
  func holdsStack(_ window: Int, _ cmd: Object) -> Bool { webKitHoldsStack(window, cmd) }
  func receive(_ cmd: Object) { apply(cmd) }
}

/// Whether a window's `stack` waits for a page of its to leave full screen. It is kept, and done then.
func webKitHoldsStack(_ window: Int, _ cmd: Object) -> Bool {
  let order = cmd["pages"] as? [Int] ?? []
  if pages.values.contains(where: {
    $0.host.fullscreen && ($0.host.window == window || order.contains($0.id))
  }) {
    heldStacks[window] = cmd
    return true
  }
  heldStacks[window] = nil
  for key in order { pages[key]?.host.window = window }
  return false
}

// MARK: - Background

extension Tab {
  /// The colour under a page that paints none of its own: `#rrggbb`, or `#rrggbbaa` whose alpha of
  /// zero is no colour at all, so what Bark draws under a page shows until the page has painted
  /// rather than a white sheet.
  func setBackground(_ hex: String) {
    let digits = hex.dropFirst()
    guard hex.hasPrefix("#"), digits.count == 6 || digits.count == 8, UInt64(digits, radix: 16) != nil
    else { return }
    setDrawsBackground(view, !(digits.count == 8 && digits.hasSuffix("00")))
  }
}

// MARK: - The page's menu

private enum LinkPlace { case tab, split, little }

private final class LinkChoice: NSObject {
  let place: LinkPlace
  /// WebKit's own "Open Link in New Window", which knows the link.
  let original: NSMenuItem
  init(_ place: LinkPlace, _ original: NSMenuItem) {
    self.place = place
    self.original = original
  }
}

/// Bark's places for a link in WebKit's menu. WebKit does not say which link its menu is for, so a
/// choice is made through WebKit's own item: that asks for a window (`PagePopups`), which is given
/// the chosen place instead.
final class LinkMenu: NSObject {
  static let shared = LinkMenu()
  private var chosen: (place: LinkPlace, at: CFTimeInterval)?

  @objc fileprivate func open(_ sender: NSMenuItem) {
    guard let choice = sender.representedObject as? LinkChoice, let action = choice.original.action
    else { return }
    chosen = (choice.place, CACurrentMediaTime())
    NSApp.sendAction(action, to: choice.original.target, from: choice.original)
  }

  /// Where the link WebKit now asks a window for goes. Whether a menu's choice took it: a tab behind
  /// this one is the shell's to open, and a split or a Little Arc the host's.
  func take(_ id: Int, _ url: URL) -> Bool {
    // WebKit asks at once or not at all: a choice it never asked about is not the next window's.
    guard let chosen, CACurrentMediaTime() - chosen.at < 1 else { return false }
    self.chosen = nil
    switch chosen.place {
    case .tab: emit("Open", id, ["url": url.absoluteString, "disposition": "BackgroundTab"])
    case .split: FileHandle.standardOutput.write(Data("link split \(id) \(url.absoluteString)\n".utf8))
    case .little: FileHandle.standardOutput.write(Data("link little \(id) \(url.absoluteString)\n".utf8))
    }
    return true
  }

  /// Puts Bark's link items where WebKit's "Open Link in New Window" was, and names for a tab what
  /// else opens in one here. The rest of the menu (Copy Link, Copy Image, spelling) is WebKit's.
  func customise(_ menu: NSMenu) {
    for item in menu.items
    where [
      "WKMenuItemIdentifierOpenImageInNewWindow", "WKMenuItemIdentifierOpenFrameInNewWindow",
      "WKMenuItemIdentifierOpenMediaInNewWindow",
    ].contains(item.identifier?.rawValue ?? "") {
      item.title = item.title.replacingOccurrences(of: "New Window", with: "New Tab")
    }
    guard
      let index = menu.items.firstIndex(where: {
        $0.identifier?.rawValue == "WKMenuItemIdentifierOpenLinkInNewWindow"
      })
    else { return }
    let original = menu.items[index]
    menu.removeItem(at: index)
    let places: [(String, LinkPlace)] = [
      ("Open Link in New Tab", .tab), ("Open Link in Split View", .split),
      ("Open Link in Little Arc", .little),
    ]
    for (offset, (title, place)) in places.enumerated() {
      let item = NSMenuItem(title: title, action: #selector(open(_:)), keyEquivalent: "")
      item.target = self
      item.representedObject = LinkChoice(place, original)
      menu.insertItem(item, at: index + offset)
    }
  }
}

// MARK: - The profile's own items in the page's menu
//
// WebKit's menu opens at once, with no time to ask the shell what to add, so each profile's items
// (its mods' commands) wait here, as the shell last said (`Session.setPageMenu`). Each shows where
// its context is under the pointer, which WebKit's own items say: a link, an image, or a selection.

private struct PageMenuItem {
  let key: Int
  let label: String
  let context: String
}

final class PageMenus: NSObject {
  static let shared = PageMenus()
  private var menus = [String: (label: String, items: [PageMenuItem])]()

  func set(_ profile: String, _ cmd: Object) {
    let items = (cmd["items"] as? [Object] ?? []).compactMap { item -> PageMenuItem? in
      guard let key = item["key"] as? Int, let label = item["label"] as? String,
        let context = item["context"] as? String
      else { return nil }
      return PageMenuItem(key: key, label: label, context: context)
    }
    if items.isEmpty {
      menus.removeValue(forKey: profile)
    } else {
      menus[profile] = (cmd["label"] as? String ?? "", items)
    }
  }

  /// What is under the pointer, as WebKit's own items for it say.
  private static func contexts(_ menu: NSMenu) -> Set<String> {
    let ids = Set(menu.items.compactMap { $0.identifier?.rawValue })
    var found: Set<String> = ["page"]
    if !ids.isDisjoint(with: ["WKMenuItemIdentifierOpenLink", "WKMenuItemIdentifierCopyLink"]) {
      found.insert("link")
    }
    if !ids.isDisjoint(with: ["WKMenuItemIdentifierCopyImage", "WKMenuItemIdentifierDownloadImage"]) {
      found.insert("image")
    }
    if !ids.isDisjoint(with: [
      "WKMenuItemIdentifierCopy", "WKMenuItemIdentifierLookUp", "WKMenuItemIdentifierSearchWeb",
    ]) {
      found.insert("selection")
    }
    return found
  }

  /// Adds the profile's items that show here to the end of the menu, in a submenu of their own.
  func customise(_ menu: NSMenu, page id: Int, profile: String) {
    guard let shown = menus[profile] else { return }
    let here = Self.contexts(menu)
    let items = shown.items.filter { here.contains($0.context) }
    guard !items.isEmpty else { return }
    let submenu = NSMenu(title: shown.label)
    for item in items {
      let entry = NSMenuItem(title: item.label, action: #selector(choose(_:)), keyEquivalent: "")
      entry.target = self
      entry.tag = item.key
      entry.representedObject = id
      submenu.addItem(entry)
    }
    let holder = NSMenuItem(title: shown.label, action: nil, keyEquivalent: "")
    holder.submenu = submenu
    menu.addItem(.separator())
    menu.addItem(holder)
  }

  @objc private func choose(_ sender: NSMenuItem) {
    guard let page = sender.representedObject as? Int else { return }
    emit("MenuItem", page, ["key": sender.tag])
  }
}

// MARK: - Smoke test input

extension Tab {
  /// A smoke run's click on the page, delivered by AppKit as a person's is. What a script
  /// dispatches carries no modifier keys, so only this shows where a ⌘-click opens its link, and
  /// only a real press lets a page start playing.
  func testClick(_ cmd: Object) {
    guard smokeRun, let window = view.window else { return }
    // The point is the page's: from its top left.
    let y = view.isFlipped ? cmd.number("y") : view.bounds.height - cmd.number("y")
    let location = view.convert(NSPoint(x: cmd.number("x"), y: y), to: nil)
    var keys: NSEvent.ModifierFlags = []
    if cmd["command"] as? Bool == true { keys.insert(.command) }
    if cmd["shift"] as? Bool == true { keys.insert(.shift) }
    for type: NSEvent.EventType in [.leftMouseDown, .leftMouseUp] {
      if let event = NSEvent.mouseEvent(
        with: type, location: location, modifierFlags: keys,
        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
        context: nil, eventNumber: 1, clickCount: 1, pressure: 1)
      {
        window.sendEvent(event)
      }
    }
  }
}
