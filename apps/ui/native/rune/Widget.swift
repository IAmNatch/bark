import Foundation
import JavaScriptCore

// One process and one bare JavaScript realm per mounted mod. The only host
// functions exchange strings or schedule a timer. No filesystem, DOM, URL
// loader, shell object or browser state is exported into this realm.
guard let js = JSContext() else { exit(1) }
let post: @convention(block) (String) -> Void = { line in
  guard line.utf8.count <= 524288, !line.contains("\n") else { exit(1) }
  FileHandle.standardOutput.write(Data((line + "\n").utf8))
}
let schedule: @convention(block) (Double, Double) -> Void = { id, ms in
  guard id.isFinite && ms.isFinite else { return }
  DispatchQueue.main.asyncAfter(deadline: .now() + min(86400, max(0.001, ms / 1000))) {
    js.objectForKeyedSubscript("__tick")?.call(withArguments: [id])
  }
}
js.exceptionHandler = { _, _ in exit(1) }
js.setObject(post, forKeyedSubscript: "__post" as NSString)
js.setObject(schedule, forKeyedSubscript: "__schedule" as NSString)
js.evaluateScript(try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8))
guard let receive = js.objectForKeyedSubscript("__receive"), !receive.isUndefined else { exit(1) }
// End a wedged realm even if it has already posted its initial tree.
let watchdog = DispatchSource.makeTimerSource(queue: .global())
watchdog.schedule(deadline: .now() + 4, repeating: 4)
watchdog.setEventHandler {
  let alive = DispatchSemaphore(value: 0)
  DispatchQueue.main.async { alive.signal() }
  if alive.wait(timeout: .now() + 3) == .timedOut { exit(1) }
}
watchdog.resume()
DispatchQueue.global().async {
  guard let initial = readLine(),
    let start = try? JSONSerialization.jsonObject(with: Data(initial.utf8)) as? [String: Any],
    let source = start["source"] as? String
  else { exit(1) }
  DispatchQueue.main.sync {
    _ = receive.call(withArguments: [initial])
    js.evaluateScript(source)
  }
  while let line = readLine() {
    DispatchQueue.main.sync { _ = receive.call(withArguments: [line]) }
  }
  exit(0)
}
dispatchMain()
