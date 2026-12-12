import Foundation

// Chromium flushes files after Electron's quit event. Wait for the process to exit,
// including an abnormal exit, before removing this preview's temporary profile.
let parent = getppid()
guard CommandLine.arguments.count == 2 else { exit(1) }
let name = CommandLine.arguments[1]
guard name.hasPrefix("bark-preview-"), name.count == "bark-preview-".count + 6,
  !name.contains("/") else { exit(1) }
let files = FileManager.default
// Match Node's os.tmpdir(), which can differ from Foundation's user cache directory.
guard let root = ProcessInfo.processInfo.environment["TMPDIR"], root.hasPrefix("/") else { exit(1) }
let directory = URL(fileURLWithPath: root, isDirectory: true).appendingPathComponent(name, isDirectory: true)
func removeProfile() {
  do {
    try files.removeItem(at: directory)
    exit(0)
  } catch {
    exit(1)
  }
}
if parent == 1 { removeProfile() }
let source = DispatchSource.makeProcessSource(identifier: parent, eventMask: .exit, queue: .main)
source.setEventHandler(handler: removeProfile)
source.setRegistrationHandler {
  if getppid() != parent { removeProfile() }
}
source.resume()
dispatchMain()
