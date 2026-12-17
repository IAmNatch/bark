import Foundation
import WebKit

@available(macOS 15.4, *)
@MainActor
enum ExtensionPolicy {
  /// Background workers and extension documents should identify the same WebKit browser
  /// as Bark's tabs. Otherwise a worker can fail before it registers any listeners.
  static func identifyBrowser(in config: WKWebExtensionController.Configuration) {
    let view = WKWebViewConfiguration()
    view.applicationNameForUserAgent = safariToken
    config.webViewConfiguration = view
  }

  /// Bark's install prompt covers required host access and declarative scripts. WebKit's
  /// allRequestedMatchPatterns also includes external messaging origins, which aren't grants.
  static func hostGrants(for ext: WKWebExtension) -> [WKWebExtension.MatchPattern: Date] {
    var patterns = ext.requestedPermissionMatchPatterns
    let groups = ext.manifest["content_scripts"] as? [[String: Any]] ?? []
    for group in groups {
      guard ["js", "css"].contains(where: { (group[$0] as? [String])?.isEmpty == false }),
        let matches = group["matches"] as? [String]
      else { continue }
      for match in matches {
        let web = match == "<all_urls>" ? "*://*/*" : match
        guard ["http://", "https://", "*://"].contains(where: web.hasPrefix),
          let pattern = try? WKWebExtension.MatchPattern(string: web)
        else { continue }
        patterns.insert(pattern)
      }
    }
    return Dictionary(uniqueKeysWithValues: patterns.map { ($0, Date.distantFuture) })
  }
}

@available(macOS 15.4, *)
@MainActor
final class ExtensionStartup {
  enum Failure: Error { case timedOut }
  private var result: Result<Void, Error>?

  // WebKit can record an error without calling the completion handler. Avoid an
  // indefinitely suspended continuation and let later packages reconcile.
  private init(_ context: WKWebExtensionContext) {
    context.loadBackgroundContent { [weak self] error in
      if let error { self?.result = .failure(error) } else { self?.result = .success(()) }
    }
  }

  static func start(_ context: WKWebExtensionContext, timeout: Duration = .seconds(5)) async throws
  {
    let startup = ExtensionStartup(context)
    let deadline = ContinuousClock.now + timeout
    while true {
      if let error = context.errors.first(where: {
        ($0 as? WKWebExtensionContext.Error)?.code == .backgroundContentFailedToLoad
      }) {
        throw error
      }
      if let result = startup.result { return try result.get() }
      guard ContinuousClock.now < deadline else { throw Failure.timedOut }
      try await Task.sleep(for: .milliseconds(20))
    }
  }
}
