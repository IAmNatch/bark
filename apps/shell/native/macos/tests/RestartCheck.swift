import Foundation

// Use the real bundle exchange with a stand-in for /usr/bin/open. Never launch an app.
@main
struct RestartCheck {
  static func main() {
    let args = CommandLine.arguments
    Handoff.swapAndOpen(app: args[1], next: args[2], dir: args[3], opener: URL(fileURLWithPath: args[4]))
  }
}
