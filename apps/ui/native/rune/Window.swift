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

// Bind to the window's display, including external displays. A generation
// rejects ticks already in the pipe when a second toggle reverses the slide.
private final class SidebarClock: NSObject {
  private var stop: (() -> Void)?
  private var start: CFTimeInterval = 0
  private var duration: CFTimeInterval = 0
  private var generation = 0

  func run(_ cmd: Object) {
    stop?()
    stop = nil
    duration = cmd.number("duration") / 1000
    guard duration > 0 else { return }
    generation = cmd["generation"] as? Int ?? 0
    start = CACurrentMediaTime()
    // A covered window may stop receiving ticks midway through the slide.
    // Finish it once, so the next exposure starts at the saved layout.
    let token = generation
    DispatchQueue.main.asyncAfter(deadline: .now() + duration + 0.02) { [weak self] in
      guard let self, self.generation == token, self.stop != nil else { return }
      self.frame()
    }
    let hz = Float(max(1, content.window?.screen?.maximumFramesPerSecond ?? 60))
    if #available(macOS 14.0, *) {
      let link = content.displayLink(target: self, selector: #selector(frame))
      link.preferredFrameRateRange = CAFrameRateRange(
        minimum: min(60, hz), maximum: hz, preferred: hz)
      link.add(to: .main, forMode: .common)
      stop = { link.invalidate() }
    } else {
      let timer = Timer(timeInterval: 1 / Double(hz), repeats: true) { [weak self] _ in
        self?.frame()
      }
      RunLoop.main.add(timer, forMode: .common)
      stop = { timer.invalidate() }
    }
  }

  @objc private func frame() {
    let fraction = min(1, (CACurrentMediaTime() - start) / duration)
    FileHandle.standardOutput.write(Data("sidebar-frame \(generation) \(fraction)\n".utf8))
    if fraction >= 1 {
      stop?()
      stop = nil
    }
  }
}

private let sidebarClock = SidebarClock()
private let content = Pages()
private let toast = ToastSurface(frame: .zero)
private var mainId: Int?
private var shortcuts = [String: String]()

// Match the glyphs published by the Effect action registry. Asking for the
// unshifted key also handles shifted digits and punctuation on other layouts.
private func shortcut(_ event: NSEvent, window id: Int) -> Bool {
  let flags = event.modifierFlags.intersection([.command, .option, .control, .shift])
  guard flags.contains(.command) || flags.contains(.control) else { return false }
  let special: [UInt16: String] = [48: "⇥", 51: "⌫", 123: "←", 124: "→"]
  let unshifted =
    flags.contains(.shift)
    ? event.characters(byApplyingModifiers: []) : event.charactersIgnoringModifiers
  guard var key = special[event.keyCode] ?? unshifted?.uppercased()
  else { return false }
  if id == mainId {
    if flags == [.control, .option, .command] && key == "N" {
      FileHandle.standardOutput.write(Data("little\n".utf8))
      return true
    }
    if flags == .command || flags == .control, let n = Int(key), (1...9).contains(n) {
      let target = flags == .command ? "tab" : "profile"
      let index = flags == .command && n == 9 ? -1 : n - 1
      FileHandle.standardOutput.write(Data("select-at \(target) \(index)\n".utf8))
      return true
    }
  }
  var prefix = ""
  if flags.contains(.control) { prefix += "⌃" }
  if flags.contains(.option) { prefix += "⌥" }
  if flags.contains(.shift) { prefix += "⇧" }
  if flags.contains(.command) { prefix += "⌘" }
  if (prefix == "⌘" || prefix == "⇧⌘") && (key == "=" || key == "+") {
    prefix = "⌘"
    key = "+"
  }
  guard let action = shortcuts[prefix + key] else { return false }
  if id != mainId
    && ![
      "OpenInTab", "CloseTab", "Reload", "CopyUrl", "GoBack", "GoForward", "ZoomIn", "ZoomOut",
      "ActualSize",
    ].contains(action)
  {
    return false
  }
  emit("Shortcut", id, ["key": action])
  return true
}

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
        ? mainId : windows.first(where: { $0.value.window === event.window })?.key
    else { return event }
    return shortcut(event, window: id) ? nil : event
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
  if op == "testShortcut" && ProcessInfo.processInfo.environment["BARK_TRIAL_SMOKE"] == "1",
    let key = cmd["key"] as? String, let code = cmd["code"] as? UInt16,
    let event = NSEvent.keyEvent(
      with: .keyDown, location: .zero,
      modifierFlags: key == "tab" ? .control : .command,
      timestamp: ProcessInfo.processInfo.systemUptime,
      windowNumber: window.windowNumber, context: nil, characters: key,
      charactersIgnoringModifiers: key,
      isARepeat: false, keyCode: code)
  {
    _ = shortcut(event, window: id)
    return
  }
  if op == "sidebarClock" {
    sidebarClock.run(cmd)
    return
  }
  if op == "defaultSettings" {
    if let url = URL(string: "x-apple.systempreferences:com.apple.Desktop-Settings.extension") {
      NSWorkspace.shared.open(url)
    }
    return
  }
  if op == "window" && mainId == nil {
    mainId = id
    shortcuts = cmd["shortcuts"] as? [String: String] ?? [:]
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
