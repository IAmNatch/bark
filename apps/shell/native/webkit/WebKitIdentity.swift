import Foundation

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
