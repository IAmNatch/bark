// Bark.app's own executable (`Contents/MacOS/Bark`, built by `scripts/pack-rune.sh`). Bark is two
// processes: the shell, in the Node the app carries (`Contents/MacOS/bark-node` running
// `Resources/app/main.js`), and the native window it starts and keeps up (`Contents/MacOS/bark-rune`).
// This starts the first and leaves.
//
// macOS sends the link or web page that launched Bark to the process it launched, as an Apple event,
// before that process could hand it on: so this one takes it, as an app, and passes it to the shell
// (`BARK_LAUNCH_LINKS`, one `open-url` or `open-file` line each, as `bark-rune` says them). It shows
// nothing, and goes once the window's process has taken over as Bark (or after a while, if it never
// does), so links after that go there.
import AppKit

let contents = Bundle.main.bundleURL.appendingPathComponent("Contents")
/** How long this waits for the window's process before it goes anyway. */
let giveUpAfter: TimeInterval = 60

final class Launcher: NSObject, NSApplicationDelegate {
  private var links: [String] = []
  private var shell: Process?

  func application(_ application: NSApplication, open urls: [URL]) {
    for url in urls {
      let line = url.isFileURL ? "open-file \(url.path)" : "open-url \(url.absoluteString)"
      // One line each: a link or a path that would break it is no link.
      if !line.contains(where: { $0 == "\n" || $0 == "\r" }) { links.append(line) }
    }
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    var environment = ProcessInfo.processInfo.environment
    environment["BARK_LAUNCH_LINKS"] = links.joined(separator: "\n")
    let process = Process()
    process.executableURL = contents.appendingPathComponent("MacOS/bark-node")
    // Arguments given to the app (`open --args`, or this run from a terminal) go to the shell, which
    // takes an address to open.
    process.arguments =
      [contents.appendingPathComponent("Resources/app/main.js").path]
      + CommandLine.arguments.dropFirst().filter { !$0.hasPrefix("-psn_") }
    process.environment = environment
    process.terminationHandler = { _ in DispatchQueue.main.async { NSApp.terminate(nil) } }
    do {
      try process.run()
    } catch {
      let alert = NSAlert()
      alert.messageText = "Bark could not start"
      alert.informativeText = error.localizedDescription
      alert.runModal()
      NSApp.terminate(nil)
      return
    }
    shell = process
    let me = ProcessInfo.processInfo.processIdentifier
    NSWorkspace.shared.notificationCenter.addObserver(
      forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: .main
    ) { note in
      let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
      if app?.bundleIdentifier == Bundle.main.bundleIdentifier && app?.processIdentifier != me {
        self.leave()
      }
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + giveUpAfter) { self.leave() }
  }

  /// Goes, leaving the shell running: it is not this process's to stop.
  private func leave() {
    shell?.terminationHandler = nil
    exit(0)
  }
}

let app = NSApplication.shared
// Bark's Dock icon and menus are the window's process's: this one has none.
app.setActivationPolicy(.prohibited)
let launcher = Launcher()
app.delegate = launcher
app.run()
