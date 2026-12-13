import AppKit
import WebKit

// Leave the Rune window and its delegate in place. A page only takes input inside its bounds.
private final class Pages: NSView {
  override var isFlipped: Bool { true }

  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    publishAppearance()
  }

  func publishAppearance() {
    let dark = effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    FileHandle.standardOutput.write(Data((dark ? "appearance Dark\n" : "appearance Light\n").utf8))
  }

  override func hitTest(_ point: NSPoint) -> NSView? {
    let hit = super.hitTest(point)
    return hit === self ? nil : hit
  }
}

private let content = Pages()
private let toast = ToastSurface(frame: .zero)
private var mainId: Int?

@_cdecl("bark_attach")
public func attach(_ pointer: UnsafeMutableRawPointer, _ render: RuneDriver) {
  driver = render
  let parent = Unmanaged<NSView>.fromOpaque(pointer).takeUnretainedValue()
  content.frame = parent.bounds
  content.autoresizingMask = [.width, .height]
  parent.addSubview(content)
  toast.surface = content
  parent.addSubview(toast)
  content.publishAppearance()
  func publishMotion() {
    toast.updateMotion()
    surfaces.values.forEach { $0.updateMotion() }
    let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    FileHandle.standardOutput.write(Data("motion \(reduced ? "reduce" : "full")\n".utf8))
  }
  publishMotion()
  _ = NSWorkspace.shared.notificationCenter.addObserver(
    forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main
  ) { _ in publishMotion() }
  NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
    guard
      let id = event.window === content.window
        ? mainId : windows.first(where: { $0.value.window === event.window })?.key,
      let key = event.charactersIgnoringModifiers?.lowercased()
    else { return event }
    let modifiers = event.modifierFlags.intersection([.command, .option, .control, .shift])
    if id == mainId && modifiers == [.command, .option] && key == "n" {
      FileHandle.standardOutput.write(Data("little\n".utf8))
      return nil
    }
    let action: String?
    if modifiers == [.command, .shift] {
      action = ["c": "CopyUrl", "+": "ZoomIn", "=": "ZoomIn"][key]
    } else if modifiers == .command {
      action =
        [
          "t": "NewTab", "l": "OpenLocation", "w": "CloseTab", "r": "Reload",
          "[": "GoBack", "]": "GoForward", ",": "ShowSettings", "s": "ToggleSidebar",
          "o": "OpenInTab", "=": "ZoomIn", "+": "ZoomIn", "-": "ZoomOut", "0": "ActualSize",
        ][key]
    } else {
      return event
    }
    guard let action else { return event }
    emit("Shortcut", id, ["key": action])
    return nil
  }
}

private let profileCommands =
  ProcessInfo.processInfo.environment["BARK_TRIAL_SMOKE"] == "1"
  && ProcessInfo.processInfo.environment["BARK_RUNE_MOTION_RUNS"] != nil

@_cdecl("bark_command")
public func command(_ json: UnsafePointer<CChar>) {
  guard
    let cmd = try? JSONSerialization.jsonObject(with: Data(bytes: json, count: strlen(json)))
      as? Object,
    let op = cmd["op"] as? String, let id = cmd["id"] as? Int,
    let window = content.window
  else { return }
  let start = profileCommands ? CACurrentMediaTime() : 0
  defer {
    let ms = profileCommands ? (CACurrentMediaTime() - start) * 1000 : 0
    if ms > 5 {
      FileHandle.standardError.write(Data("AppKit \(op) \(id) \(ms) ms\n".utf8))
    }
  }
  if op == "defaultSettings" {
    if let url = URL(string: "x-apple.systempreferences:com.apple.Desktop-Settings.extension") {
      NSWorkspace.shared.open(url)
    }
    return
  }
  if op == "window" && mainId == nil {
    mainId = id
    window.contentMinSize = NSSize(width: cmd.number("minWidth"), height: cmd.number("minHeight"))
    func size() {
      let origin = window.contentRect(forFrameRect: window.frame).origin
      emit(
        "Size", id,
        [
          "x": origin.x, "y": origin.y, "width": content.bounds.width,
          "height": content.bounds.height,
        ])
    }
    size()
    let center = NotificationCenter.default
    _ = center.addObserver(forName: NSWindow.didResizeNotification, object: window, queue: nil) {
      _ in size()
    }
    _ = center.addObserver(forName: NSWindow.didMoveNotification, object: window, queue: nil) { _ in
      size()
    }
    for (name, tag, field, value) in [
      (NSWindow.didBecomeKeyNotification, "Key", "active", true),
      (NSWindow.didResignKeyNotification, "Key", "active", false),
      (NSWindow.didEnterFullScreenNotification, "FullScreen", "value", true),
      (NSWindow.didExitFullScreenNotification, "FullScreen", "value", false),
    ] {
      _ = center.addObserver(forName: name, object: window, queue: nil) { _ in
        if name == NSWindow.didResignKeyNotification {
          FileHandle.standardOutput.write(Data("overlay-blur\n".utf8))
        }
        emit(tag, id, [field: value])
      }
    }
    emit("Key", id, ["active": window.isKeyWindow])
    return
  }
  if op == "ui" || (op == "create" && !(cmd["profile"] is String)) {
    emit("Failed", id, ["message": "Rune chrome requires a native surface"])
    return
  }
  if op == "surface" {
    surfaces[id] = SurfaceView(id)
    return
  }
  if let surface = surfaces[id] {
    surface.receive(op, cmd)
    if op == "bounds" { toast.place() }
    return
  }
  if op == "stack" {
    let parent = id == mainId ? content : windows[id]?.window.contentView
    let order: [NSView] = (cmd["pages"] as? [Int] ?? []).compactMap { key in
      if let surface = surfaces[key] { return surface }
      return pages[key]?.view
    }
    if id != mainId { windows[id]?.promotesOnZoom = (cmd["little"] as? Bool == true) }
    // Restacking an unchanged page tree detaches live Metal layers and
    // WebKit views from their window, interrupting the display link.
    if let parent, !parent.subviews.elementsEqual(order, by: { $0 === $1 }) {
      parent.subviews = order
    }
    return
  }
  guard id == mainId else {
    apply(cmd)
    if op == "bounds" { toast.place() }
    return
  }
  switch op {
  case "toast":
    toast.update(cmd)
    if ProcessInfo.processInfo.environment["BARK_TRIAL_SMOKE"] == "1" {
      FileHandle.standardOutput.write(Data("toast \(toast.probe())\n".utf8))
    }

  case "show", "focusWindow": window.makeKeyAndOrderFront(nil)
  case "close": window.performClose(nil)
  case "maximize": window.zoom(nil)
  case "minimize": window.miniaturize(nil)
  case "fullscreen":
    if window.styleMask.contains(.fullScreen) != (cmd["value"] as? Bool) {
      window.toggleFullScreen(nil)
    }
  case "buttons":
    for button: NSWindow.ButtonType in [.closeButton, .miniaturizeButton, .zoomButton] {
      window.standardWindowButton(button)?.isHidden = cmd["value"] as? Bool == false
    }
  default: break
  }
}

// Deliver the smoke test through AppKit so a web surface covering the sidebar fails the test.
@_cdecl("bark_click")
public func click(_ id: Int32, _ x: Float, _ y: Float) {
  guard ProcessInfo.processInfo.environment["BARK_TRIAL_SMOKE"] == "1" else { return }
  DispatchQueue.main.async {
    guard let view: NSView = id == 0 ? content : surfaces[Int(id)], let window = view.window else {
      return
    }
    let location = view.convert(NSPoint(x: CGFloat(x), y: CGFloat(y)), to: nil)
    for type: NSEvent.EventType in [.leftMouseDown, .leftMouseUp] {
      if let event = NSEvent.mouseEvent(
        with: type, location: location, modifierFlags: [],
        timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
        context: nil, eventNumber: 1, clickCount: 1, pressure: 1)
      {
        window.sendEvent(event)
      }
    }
  }
}
