import WebKit

// `BlockingCheck.swift` compiles this file alone.
#if canImport(BarkHost)
  import BarkHost
#endif

/// Bark's ad and tracker blocking on WebKit's pages (`docs/content-blocking.md`): the shell's content-
/// blocker lists, compiled once and kept by WebKit between launches under their identifiers, the sites
/// paused in each profile, and the scripts every frame runs from the start.
final class Blocking {
  static let shared = Blocking()
  private(set) var lists = [WKContentRuleList]()
  /// Where WebKit keeps compiled lists; `BlockingCheck.swift` gives its own.
  var store = WKContentRuleListStore.default()
  /// The sites paused, by profile.
  private var paused = [String: Set<String>]()
  private(set) var scripts = [WKUserScript]()
  /// The world the hiding script runs in, apart from the page's own scripts.
  private let world = WKContentWorld.world(name: "Bark blocking")
  /// Each `blocking` command, and the one whose lists are in use, so a slower compile of an older one never
  /// replaces a newer one's lists.
  private var generation = 0
  private var applied = 0
  private let prefix = "bark-blocking-"
  /// The command whose lists WebKit has not compiled, until a page of its needs them (`pageOpened`).
  private var waiting: Object?

  /// Whether the profile paused blocking on `host`, or a site it is under.
  func isPaused(_ profile: String, _ host: String) -> Bool {
    guard let sites = paused[profile] else { return false }
    var at = Substring(host.lowercased())
    while true {
      if sites.contains(String(at)) { return true }
      guard let dot = at.firstIndex(of: ".") else { return false }
      at = at[at.index(after: dot)...]
    }
  }

  private func readPaused(_ cmd: Object) {
    let byProfile = cmd["paused"] as? [String: [String]] ?? [:]
    paused = byProfile.mapValues { Set($0.map { $0.lowercased() }) }
  }

  /// The sites paused changed, and nothing else (`blockingPaused`): no list compiles again.
  func applyPaused(_ cmd: Object) {
    readPaused(cmd)
    for tab in pages.values { tab.blockingChanged() }
  }

  func apply(_ cmd: Object) {
    generation += 1
    let current = generation
    readPaused(cmd)
    let page = cmd["pageScript"] as? String ?? ""
    let isolated = cmd["isolatedScript"] as? String ?? ""
    scripts =
      (page.isEmpty
        ? []
        : [WKUserScript(source: page, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: .page)])
      + (isolated.isEmpty
        ? []
        : [
          WKUserScript(source: isolated, injectionTime: .atDocumentStart, forMainFrameOnly: false, in: world)
        ])
    // The scripts and the sites paused hold from now, so a page reloaded at once (pausing a site) has
    // them; the lists follow once they are compiled.
    for tab in pages.values { tab.blockingChanged() }
    waiting = nil
    // Compiling the downloaded lists takes a core for many seconds and hundreds of megabytes in Bark's own
    // process, each time one is updated, and most profiles open no WebKit page. The bundled list's rules
    // (`prune` off) are compiled ahead all the same: once, for the first page to have while the rest compile.
    load(cmd, current, compiles: !pages.isEmpty || cmd["prune"] as? Bool == false)
  }

  /// A page of WebKit's opened: the lists that waited for one are compiled, and reach it as they are ready.
  func pageOpened() {
    guard let cmd = waiting else { return }
    waiting = nil
    load(cmd, generation, compiles: true)
  }

  /// Takes the command's lists from WebKit's store. With one missing there, compiles it, or without
  /// `compiles` leaves the lists as they are until a page opens.
  private func load(_ cmd: Object, _ current: Int, compiles: Bool) {
    let wanted = (cmd["lists"] as? [Object] ?? []).compactMap { list -> (String, String)? in
      guard let id = list["id"] as? String, let path = list["path"] as? String else { return nil }
      return (id, path)
    }
    guard let store else { return }
    var found = [WKContentRuleList?](repeating: nil, count: wanted.count)
    var missing = false
    let group = DispatchGroup()
    for (index, (id, path)) in wanted.enumerated() {
      group.enter()
      store.lookUpContentRuleList(forIdentifier: id) { list, _ in
        if let list {
          DispatchQueue.main.async {
            found[index] = list
            group.leave()
          }
          return
        }
        guard compiles else {
          DispatchQueue.main.async {
            missing = true
            group.leave()
          }
          return
        }
        guard let json = try? String(contentsOfFile: path, encoding: .utf8) else {
          FileHandle.standardError.write(Data("Blocking list \(id) could not be read\n".utf8))
          group.leave()
          return
        }
        store.compileContentRuleList(forIdentifier: id, encodedContentRuleList: json) { list, error in
          if let error {
            FileHandle.standardError.write(Data("Blocking list \(id) did not compile: \(error)\n".utf8))
          }
          DispatchQueue.main.async {
            found[index] = list
            group.leave()
          }
        }
      }
    }
    group.notify(queue: .main) { [self] in
      if missing {
        guard current == generation else { return }
        waiting = cmd
        // A page may have opened while the store was asked.
        if !pages.isEmpty { pageOpened() }
        return
      }
      // An older command's lists serve until a newer one's are ready: the bundled list's, at launch, while
      // the rest wait for a page or compile.
      guard current > applied || current == generation else { return }
      applied = current
      lists = found.compactMap { $0 }
      for tab in pages.values { tab.blockingChanged() }
      // What an older run compiled and this one no longer uses goes, so WebKit keeps one copy; not for
      // provisional rules (the bundled list's at launch), whose next rules use what an older run compiled.
      guard current == generation, cmd["prune"] as? Bool != false else { return }
      // The provisional rules' lists stay too, for the next launch's provisional rules.
      let kept = Set(wanted.map(\.0)).union(cmd["keep"] as? [String] ?? [])
      store.getAvailableContentRuleListIdentifiers { identifiers in
        // A newer command may want one of them again.
        guard current == self.generation else { return }
        for id in identifiers ?? [] where id.hasPrefix(self.prefix) && !kept.contains(id) {
          store.removeContentRuleList(forIdentifier: id) { _ in }
        }
      }
    }
  }
}
