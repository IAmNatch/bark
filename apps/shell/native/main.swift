import AppKit

let app = NSApplication.shared
app.setActivationPolicy(.regular)
app.finishLaunching()
let monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
  guard event.modifierFlags.intersection(.deviceIndependentFlagsMask) == .command,
    let key = event.charactersIgnoringModifiers,
    let host = windows.values.first(where: { $0.window.isKeyWindow })
  else { return event }
  if let action = [
    "t": "NewTab", "l": "OpenLocation", "w": "CloseTab", "r": "Reload", "[": "GoBack",
    "]": "GoForward", ",": "ShowSettings",
  ][key] {
    emit("Shortcut", host.id, ["key": action])
    return nil
  }
  if key == "q" {
    emit("Close", host.id)
    return nil
  }
  if let selector = ["a": "selectAll:", "c": "copy:", "v": "paste:", "x": "cut:", "z": "undo:"][key]
  {
    app.sendAction(Selector(selector), to: nil, from: nil)
    return nil
  }
  return event
}
DispatchQueue.global().async {
  while let line = readLine() {
    guard let data = line.data(using: .utf8),
      let cmd = try? JSONSerialization.jsonObject(with: data) as? Object
    else { continue }
    DispatchQueue.main.async { apply(cmd) }
  }
  DispatchQueue.main.async { NSApp.terminate(nil) }
}
app.run()
