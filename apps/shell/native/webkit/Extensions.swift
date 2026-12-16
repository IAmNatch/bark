import AppKit
import BarkHost
import WebKit

// The controller belongs to the profile, including when its last tab sleeps. Reloading
// a context can replay runtime.onInstalled and discard compiled blocking rules.
@available(macOS 15.4, *)
@MainActor
final class ExtensionHost: NSObject, WKWebExtensionControllerDelegate {
  private static var hosts = [String: ExtensionHost]()
  private static let registerScheme: Void = WKWebExtension.MatchPattern.registerCustomURLScheme(
    "chrome-extension")

  static func get(_ profile: String, _ store: String?) -> ExtensionHost? {
    guard let store, let uuid = UUID(uuidString: store) else { return nil }
    if let host = hosts[profile] { return host }
    let host = ExtensionHost(profile, uuid, dataStore(profile, store))
    hosts[profile] = host
    return host
  }

  static func retire(_ profile: String) {
    guard let host = hosts.removeValue(forKey: profile) else { return }
    host.revision += 1
    if let pending = host.pending {
      host.pending = nil
      failed(pending.id)
    }
    host.controller.delegate = nil
    for context in host.controller.extensionContexts { try? host.controller.unload(context) }
    host.windows.removeAll()
  }

  private let profile: String
  let controller: WKWebExtensionController
  private var revision = 0
  private var loading: Task<Void, Never>?
  private var windows = [Int: ExtensionWindow]()
  private var focused: ExtensionWindow?
  private var contexts = [String: WKWebExtensionContext]()
  private static let supported = [
    "eimadpbcbfnmbkopoojfekhnkhdbieeh", "ddkjiahejlhfcafbddmgiahcphecmpfh",
  ]
  private static let permissions: Set<String> = [
    "storage", "unlimitedStorage", "scripting", "alarms", "activeTab", "declarativeNetRequest",
  ]

  private init(_ profile: String, _ uuid: UUID, _ store: WKWebsiteDataStore) {
    _ = Self.registerScheme
    self.profile = profile
    let config = WKWebExtensionController.Configuration(identifier: uuid)
    config.defaultWebsiteDataStore = store
    ExtensionPolicy.identifyBrowser(in: config)
    controller = WKWebExtensionController(configuration: config)
    super.init()
    controller.delegate = self
  }

  /// Replace only changed packages. A pending parse cannot outlive an uninstall or a profile.
  func reconcile(_ packages: [[String: String]], removed: String?, serial: Int) {
    revision += 1
    let generation = revision
    let wanted = packages.filter { Self.supported.contains($0["id"] ?? "") }
    for (id, context) in contexts
    where !wanted.contains(where: {
      $0["id"] == id && $0["version"] == context.webExtension.version
    }) {
      try? controller.unload(context)
      contexts[id] = nil
    }
    let previous = loading
    loading = Task { @MainActor in
      defer { engineLine.reply(serial, Array(contexts.keys)) }
      // A replacement must wait for a pending uninstall to finish erasing its predecessor.
      await previous?.value
      if let removed, Self.supported.contains(removed), contexts[removed] == nil {
        let records = await controller.dataRecords(ofTypes: [.local, .session, .synchronized])
        let own = records.filter { $0.uniqueIdentifier == removed }
        if !own.isEmpty {
          await controller.removeData(ofTypes: [.local, .session, .synchronized], from: own)
        }
      }
      for package in wanted {
        guard let id = package["id"], let path = package["path"], path.hasPrefix("/"),
          contexts[id] == nil, revision == generation
        else { continue }
        do {
          let ext = try await WKWebExtension(
            resourceBaseURL: URL(fileURLWithPath: path, isDirectory: true))
          guard revision == generation, ext.version == package["version"],
            ext.requestedPermissions.allSatisfy({ Self.permissions.contains($0.rawValue) })
          else { continue }
          let context = WKWebExtensionContext(for: ext)
          context.uniqueIdentifier = id
          context.baseURL = URL(string: "chrome-extension://\(id)/")!
          context.grantedPermissions = Dictionary(
            uniqueKeysWithValues:
              ext.requestedPermissions.map { ($0, Date.distantFuture) })
          context.grantedPermissionMatchPatterns = ExtensionPolicy.hostGrants(for: ext)
          try controller.load(context)
          contexts[id] = context
          if ext.hasBackgroundContent {
            do { try await ExtensionStartup.start(context) } catch {
              if contexts[id] === context {
                try? controller.unload(context)
                contexts[id] = nil
              }
              throw error
            }
          }
        } catch {
          NSLog("WebKit failed to start extension %@: %@", id, error.localizedDescription)
        }
      }
    }
  }

  func webExtensionController(
    _ controller: WKWebExtensionController, openWindowsFor context: WKWebExtensionContext
  ) -> [any WKWebExtensionWindow] {
    var result = windows.values.filter { $0 !== focused }
    if let focused { result.insert(focused, at: 0) }
    return result
  }

  func webExtensionController(
    _ controller: WKWebExtensionController, focusedWindowFor context: WKWebExtensionContext
  ) -> (any WKWebExtensionWindow)? { focused }

  func webExtensionController(
    _ controller: WKWebExtensionController, didUpdate action: WKWebExtension.Action,
    forExtensionContext context: WKWebExtensionContext
  ) {
    guard let active = focused?.active, contexts[context.uniqueIdentifier] === context else {
      return
    }
    badge(context, active)
  }

  private func badge(_ context: WKWebExtensionContext, _ tab: ExtensionTab) {
    engineLine.emit(
      "ExtensionBadge", tab.id,
      [
        "profile": profile, "extension": context.uniqueIdentifier,
        "text": context.action(for: tab)?.badgeText ?? "",
      ])
  }

  func tab(_ action: String, _ id: Int, _ windowID: Int) {
    if action == "attach", let view = pages[id]?.view,
      view.configuration.webExtensionController === controller
    {
      if windows[windowID] == nil {
        let window = ExtensionWindow()
        windows[windowID] = window
        controller.didOpenWindow(window)
      }
      guard let window = windows[windowID], !window.tabs.contains(where: { $0.id == id }) else {
        return
      }
      let tab = ExtensionTab(id, view, window)
      window.tabs.append(tab)
      controller.didOpenTab(tab)
      tab.observe(controller)
      return
    }
    guard let window = windows[windowID], let tab = window.tabs.first(where: { $0.id == id }) else {
      return
    }
    if action == "select" {
      let previous = window.active
      window.active = tab
      if focused !== window {
        focused = window
        controller.didFocusWindow(window)
      }
      if previous !== tab { controller.didActivateTab(tab, previousActiveTab: previous) }
      for context in contexts.values { badge(context, tab) }
    } else if action == "detach" {
      window.tabs.removeAll { $0 === tab }
      if window.active === tab { window.active = nil }
      controller.didCloseTab(tab)
      if window.tabs.isEmpty {
        if focused === window { focused = nil }
        windows[windowID] = nil
        controller.didCloseWindow(window)
      }
    }
  }

  // Only an action on the selected tab can open a popup. Do not let an install
  // event create a second welcome tab in the other engine.
  private var pending: (context: WKWebExtensionContext, id: Int)?
  func openPopup(_ id: Int, _ fields: Object) {
    guard let key = fields["extension"] as? String, let context = contexts[key],
      let page = fields["page"] as? Int
    else { return Self.failed(id) }
    // A settings change from the other engine uses an offscreen document.
    // It must never simulate a user gesture or inherit access to the selected tab.
    if page == 0 {
      guard let configuration = context.webViewConfiguration,
        let action = context.webExtension.manifest["action"] as? Object,
        let path = action["default_popup"] as? String
      else { return Self.failed(id) }
      let view = WKWebView(frame: .zero, configuration: configuration)
      view.load(URLRequest(url: context.baseURL.appendingPathComponent(path)))
      Self.register(id, view, nil, context)
      return
    }
    guard let tab = focused?.active, tab.id == page,
      context.action(for: tab)?.presentsPopup == true
    else { return Self.failed(id) }
    guard pending == nil else { return Self.failed(id) }
    pending = (context, id)
    context.performAction(for: tab)
    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
      guard self?.pending?.id == id else { return }
      self?.pending = nil
      Self.failed(id)
    }
  }

  static func failed(_ id: Int) {
    engineLine.emit("Failed", id, ["message": "WebKit could not open this extension."])
  }

  func webExtensionController(
    _ controller: WKWebExtensionController, presentActionPopup action: WKWebExtension.Action,
    for context: WKWebExtensionContext, completionHandler: @escaping (Error?) -> Void
  ) {
    guard let pending, pending.context === context, let view = action.popupWebView else {
      completionHandler(CocoaError(.userCancelled))
      return
    }
    self.pending = nil
    Self.register(pending.id, view, action, context)
    completionHandler(nil)
  }

  private static func register(
    _ id: Int, _ view: WKWebView, _ action: WKWebExtension.Action?, _ context: WKWebExtensionContext
  ) {
    view.frame = CGRect(x: 0, y: 0, width: 800, height: 600)
    view.wantsLayer = true
    view.layer?.masksToBounds = true
    Self.popups[id] = (action, view)
    Task { @MainActor in
      for _ in 0..<150 {
        guard Self.popups[id]?.view === view else { return }
        if !view.isLoading, let url = view.url, url.scheme == "chrome-extension",
          url.host == context.uniqueIdentifier
        {
          engineLine.emit("Ready", id)
          engineLine.emit("Commit", id, ["url": url.absoluteString])
          engineLine.emit("Finish", id)
          return
        }
        try? await Task.sleep(nanoseconds: 20_000_000)
      }
      Self.failed(id)
    }
  }

  private static var popups = [Int: (action: WKWebExtension.Action?, view: WKWebView)]()
  static func popup(_ id: Int) -> WKWebView? { popups[id]?.view }
  static func dispose(_ id: Int) {
    if let popup = popups.removeValue(forKey: id) {
      popup.view.removeFromSuperview()
      popup.action?.closePopup()
    }
    for host in hosts.values where host.pending?.id == id { host.pending = nil }
  }
}

@available(macOS 15.4, *)
@MainActor
private final class ExtensionWindow: NSObject, WKWebExtensionWindow {
  var tabs = [ExtensionTab]()
  weak var active: ExtensionTab?
  func tabs(for context: WKWebExtensionContext) -> [any WKWebExtensionTab] { tabs }
  func activeTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { active }
}

@available(macOS 15.4, *)
@MainActor
private final class ExtensionTab: NSObject, WKWebExtensionTab {
  let id: Int
  weak var view: WKWebView?
  weak var owner: ExtensionWindow?
  init(_ id: Int, _ view: WKWebView, _ owner: ExtensionWindow) {
    self.id = id
    self.view = view
    self.owner = owner
  }
  private var observers = [NSKeyValueObservation]()
  func observe(_ controller: WKWebExtensionController) {
    guard let view else { return }
    func watch<T>(_ path: KeyPath<WKWebView, T>, _ property: WKWebExtension.TabChangedProperties) {
      observers.append(
        view.observe(path, options: .new) { [weak self, weak controller] _, _ in
          MainActor.assumeIsolated {
            if let self { controller?.didChangeTabProperties(property, for: self) }
          }
        })
    }
    watch(\.url, .URL)
    watch(\.title, .title)
    watch(\.isLoading, .loading)
  }
  func window(for context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { owner }
  func webView(for context: WKWebExtensionContext) -> WKWebView? { view }
}
