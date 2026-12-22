import WebKit

// What `Blocking.swift` uses of the rest of the module.
typealias Object = [String: Any]
final class Tab {
  var changes = 0
  func blockingChanged() { changes += 1 }
}
var pages = [Int: Tab]()

/// When the lists are compiled: the bundled one at once, the downloaded ones for the first WebKit page.
@main struct BlockingCheck {
  @MainActor static func main() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("bark-blocking-\(getpid())")
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: root) }
    let rule = #"[{"trigger":{"url-filter":"tracker"},"action":{"type":"block"}}]"#
    func list(_ name: String) throws -> Object {
      let path = root.appendingPathComponent(name + ".json")
      try rule.write(to: path, atomically: true, encoding: .utf8)
      return ["id": "bark-blocking-" + name, "path": path.path]
    }
    let bundled: Object = ["lists": [try list("bundled")], "prune": false]
    let full: Object = ["lists": [try list("full")], "prune": true, "keep": ["bark-blocking-bundled"]]

    let blocking = Blocking()
    let store = WKContentRuleListStore(url: root.appendingPathComponent("store"))!
    blocking.store = store
    func compiled() -> [String] {
      var all: [String]?
      store.getAvailableContentRuleListIdentifiers { all = ($0 ?? []).sorted() }
      wait("the store") { all != nil }
      return all!
    }
    func using(_ name: String) -> Bool { blocking.lists.map(\.identifier) == ["bark-blocking-" + name] }

    // The full rules follow before the bundled list's are compiled, as they may at a first launch.
    blocking.apply(bundled)
    blocking.apply(full)
    wait("the bundled list, while the full one waits") { using("bundled") }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.5))
    precondition(compiled() == ["bark-blocking-bundled"], "with no page, the full list is not compiled")

    // The first page has the bundled list until the full one is compiled, and is told then.
    let tab = Tab()
    pages[1] = tab
    blocking.pageOpened()
    precondition(using("bundled"))
    wait("the full list, for the page") { using("full") }
    precondition(tab.changes == 1)

    // With a page open, a new list is compiled at once, and what it replaced goes.
    blocking.apply(["lists": [try list("newer")], "prune": true, "keep": ["bark-blocking-bundled"]])
    wait("a newer list") { using("newer") }
    wait("the replaced list to go") { compiled() == ["bark-blocking-bundled", "bark-blocking-newer"] }

    // A list turned off is off at once, page or none.
    pages = [:]
    blocking.apply(["lists": [Object](), "prune": true])
    wait("no lists") { blocking.lists.isEmpty }
  }

  @MainActor static func wait(_ what: String, _ done: () -> Bool) {
    let give = Date(timeIntervalSinceNow: 10)
    while !done() {
      precondition(Date() < give, "waited for \(what)")
      RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
    }
  }
}
