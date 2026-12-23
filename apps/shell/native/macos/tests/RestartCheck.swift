import Foundation

// The real exchange of the apps, with a stand-in for /usr/bin/open: `<app> <next> <dir> <opener> <parent>`,
// then `go` or `cancel`. Never launches an app.
@main
struct RestartCheck {
  static func main() {
    let args = CommandLine.arguments
    guard
      let restart = Restart(
        app: args[1], next: args[2], dir: args[3], parent: pid_t(args[5]) ?? 0,
        opener: URL(fileURLWithPath: args[4]))
    else { exit(2) }
    restart.begin()
    if args[6] == "go" { restart.commit() } else { restart.cancel() }
    restart.finish()
  }
}
