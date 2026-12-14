import AppKit

/// What draws a browser engine's pages in Rune's windows. The window composites the views it gives,
/// among Rune's own surfaces, in the order the shell stacks them, and hands it every other command for a
/// page or a window that is not the main one. WebKit's is `WebKitPages` (`PageEngine.swift`); another
/// engine adds one of its own and sets `pageViews` to it.
protocol PageViewProvider {
  /// The view that draws the page with this id, while it has one.
  func view(_ id: Int) -> NSView?
  /// Whether a window's `stack` waits on a page of the engine's (one shown full screen, say); the engine
  /// keeps it and does it later.
  func holdsStack(_ window: Int, _ cmd: Object) -> Bool
  /// A command for one of the engine's pages, or one of its windows.
  func receive(_ cmd: Object)
}

/// The engine whose pages this process draws.
var pageViews: PageViewProvider = WebKitPages()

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

// Leaving is the browser's to decide: it may have downloads to ask about, "Quit Bark?" to ask
// first, and state to save. Rune's window and app delegates are winit's, which close and quit at
// once, and they stay the delegates: winit looks its own up. So the two methods that decide are
// replaced on their classes, and give way to the originals once the browser has agreed.
private enum Leaving {
  /// The browser closed the main window (`close`): its delegate lets that close through.
  private static var closing = false
  /// AppKit holds a quit of the system's until the browser answers (`terminate`).
  private static var held = false
  private static var holds = 0
  private static var agreed = false
  /// Rune's own answer to a quit, which notes that the app is quitting.
  private static var note: (() -> Void)?

  static func install(_ window: NSWindow, _ id: Int) {
    let close = #selector(NSWindowDelegate.windowShouldClose(_:))
    if let delegate = window.delegate,
      let method = class_getInstanceMethod(object_getClass(delegate), close)
    {
      typealias Decide = @convention(c) (AnyObject, Selector, AnyObject?) -> ObjCBool
      let original = unsafeBitCast(method_getImplementation(method), to: Decide.self)
      let decide: @convention(block) (AnyObject, AnyObject?) -> ObjCBool = { delegate, sender in
        if closing || sender !== content.window { return original(delegate, close, sender) }
        emit("Close", id)
        return false
      }
      method_setImplementation(method, imp_implementationWithBlock(decide))
    } else {
      FileHandle.standardError.write(Data("The window closes without asking the browser\n".utf8))
    }
    let terminate = #selector(NSApplicationDelegate.applicationShouldTerminate(_:))
    guard let delegate = NSApp.delegate, let type = object_getClass(delegate) else { return }
    typealias Reply = @convention(c) (AnyObject, Selector, NSApplication) -> UInt
    let method = class_getInstanceMethod(type, terminate)
    let original = method.map { unsafeBitCast(method_getImplementation($0), to: Reply.self) }
    note = { _ = original?(delegate, terminate, NSApp) }
    let reply: @convention(block) (AnyObject, NSApplication) -> UInt = { delegate, app in
      if agreed {
        return original?(delegate, terminate, app)
          ?? NSApplication.TerminateReply.terminateNow.rawValue
      }
      // The menu's Quit and ⌘Q come as the app's own event, and may be asked about first. The
      // Dock's, a logout's and a shutdown's come as an Apple event, and wait for the answer:
      // cancelling one of those would cancel the logout.
      if NSAppleEventManager.shared().currentAppleEvent == nil {
        FileHandle.standardOutput.write(Data("quit asked\n".utf8))
        return NSApplication.TerminateReply.terminateCancel.rawValue
      }
      FileHandle.standardOutput.write(Data("quit\n".utf8))
      held = true
      holds += 1
      let hold = holds
      // A browser that never answers must not keep the Mac from shutting down. AppKit waits in
      // its modal run loop mode, where a timer in the common modes still fires.
      let deadline = Timer(timeInterval: 5, repeats: false) { _ in
        if held && holds == hold { answer(true) }
      }
      RunLoop.main.add(deadline, forMode: .common)
      return NSApplication.TerminateReply.terminateLater.rawValue
    }
    let replace = imp_implementationWithBlock(reply)
    if let method {
      method_setImplementation(method, replace)
    } else if class_addMethod(type, terminate, replace, "Q@:@") {
      // AppKit notes which optional methods its delegate answers when it is set.
      NSApp.delegate = delegate
    }
  }

  static func close(_ window: NSWindow) {
    closing = true
    window.performClose(nil)
  }

  /// The browser's answer to a quit: it goes ahead, or a question the browser is asking stops it.
  static func answer(_ go: Bool) {
    if go { agreed = true }
    guard held else { return }
    held = false
    if go { note?() }
    NSApp.reply(toApplicationShouldTerminate: go)
  }
}

// A window resize reaches Node, which lays the views out and sends their bounds: one round trip,
// through which a view kept its old frame beside a strip of bare window. Meanwhile AppKit moves
// each with the window the way its place says Node will: a view that spans an axis keeps its
// margins there, one by an edge stays by it, and one clear of both floats between them. Node's
// bounds follow, and are the truth.
func followWindow(_ view: NSView) {
  guard let room = view.superview?.bounds.size else { return }
  let frame = view.frame
  func axis(
    _ lead: CGFloat, _ size: CGFloat, _ trail: CGFloat, _ before: NSView.AutoresizingMask,
    _ along: NSView.AutoresizingMask, _ after: NSView.AutoresizingMask
  ) -> NSView.AutoresizingMask {
    if lead <= size && trail <= size { return along }
    if lead <= size { return after }
    return trail <= size ? before : [before, after]
  }
  view.autoresizingMask = axis(
    frame.minX, frame.width, room.width - frame.maxX, .minXMargin, .width, .maxXMargin
  ).union(
    axis(frame.minY, frame.height, room.height - frame.maxY, .minYMargin, .height, .maxYMargin))
}

// Settings ▸ Appearance ▸ Window opacity. Rune's window is clear (`main.rs`) and draws its theme
// only as strongly as the setting says, so under that the sidebar's material blurs the desktop, as
// AppKit's own sidebars do. It sits in Rune's view under its Metal layer and every page: a layer of
// a lower zPosition composites below its siblings whatever order AppKit sorts them in.
// The theme's light or dark scheme (`presentScheme` in `rune/main.ts`), which the AppKit parts Bark
// draws take in place of the system's: the sidebar's blur, alerts and choosers. Never the window's
// own, whose views would then hide the system's appearance from `Pages`, which reports it.
var themeAppearance: NSAppearance?

private enum Vibrancy {
  // Seen, never pressed: a press falls through to Rune's view, which owns the sidebar.
  private final class Blur: NSVisualEffectView {
    override func hitTest(_ point: NSPoint) -> NSView? { nil }
    override func isAccessibilityElement() -> Bool { false }
  }
  private static var view: NSVisualEffectView?

  static func show(_ on: Bool, in parent: NSView) {
    if !on {
      view?.removeFromSuperview()
      view = nil
      return
    }
    guard view == nil else { return }
    let blur = Blur(frame: parent.bounds)
    blur.appearance = themeAppearance
    blur.material = .sidebar
    blur.blendingMode = .behindWindow
    blur.state = .followsWindowActiveState
    blur.autoresizingMask = [.width, .height]
    blur.wantsLayer = true
    parent.addSubview(blur, positioned: .below, relativeTo: nil)
    blur.layer?.zPosition = -1
    view = blur
  }

  static func follow() { view?.appearance = themeAppearance }
}

// winit centres a new window on the screen its first frame falls on, the primary display, which
// need not be the one in use: Bark opened from the Dock on a second display came up on the other,
// out of sight. It opens on the screen the pointer is on instead, and inside what that screen
// leaves free of the menu bar and the Dock.
private func placeOnActiveScreen(_ window: NSWindow) {
  let pointer = NSEvent.mouseLocation
  guard
    let screen = NSScreen.screens.first(where: { NSMouseInRect(pointer, $0.frame, false) })
      ?? NSScreen.main
  else { return }
  let room = screen.visibleFrame
  if window.screen == screen && room.contains(window.frame) { return }
  var frame = window.frame
  frame.size.width = min(frame.width, room.width)
  frame.size.height = min(frame.height, room.height)
  frame.origin = NSPoint(x: room.midX - frame.width / 2, y: room.midY - frame.height / 2)
  window.setFrame(frame, display: false)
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
  if id != mainId && !windowActions.contains(action) { return false }
  emit("Shortcut", id, ["key": action])
  return true
}

/// What a window of its own (a Little Arc, Peek) runs on its own page; its other keys are the page's.
private let windowActions: Set<String> = [
  "OpenInTab", "CloseTab", "Reload", "CopyUrl", "GoBack", "GoForward", "ZoomIn", "ZoomOut", "ActualSize",
]

/// An action chosen in the menu bar (`Menu.swift`): run as its shortcut would be, in the window in
/// front when that window runs it, and in Bark's otherwise.
func runMenuAction(_ action: String) {
  guard let main = mainId else { return }
  let front = NSApp.keyWindow
  if front !== content.window, windowActions.contains(action),
    let id = windows.first(where: { $0.value.window === front })?.key
  {
    emit("Shortcut", id, ["key": action])
    return
  }
  emit("Shortcut", main, ["key": action])
}

@_cdecl("bark_attach")
public func attach(
  _ pointer: UnsafeMutableRawPointer, _ render: RuneDriver, _ read: RuneReader
) {
  driver = render
  reader = read
  let parent = Unmanaged<NSView>.fromOpaque(pointer).takeUnretainedValue()
  content.frame = parent.bounds
  content.autoresizingMask = [.width, .height]
  parent.addSubview(content)
  toast.surface = content
  parent.addSubview(toast)
  WindowTree.install(shell: parent, stack: content, toast: toast)
  // Rune's view hears the pointer whoever has the keyboard (`Pointer.swift`).
  PointerRelay.install(on: parent)
  content.publishAppearance()
  func publishMotion() {
    toast.updateMotion()
    surfaces.values.forEach { $0.updateMotion() }
    let reduced = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    FileHandle.standardOutput.write(Data("motion \(reduced ? "reduce" : "full")\n".utf8))
  }
  publishMotion()
  // Another app became the active one, or Bark was hidden: a video playing on screen floats on.
  _ = NotificationCenter.default.addObserver(
    forName: NSApplication.didResignActiveNotification, object: nil, queue: .main
  ) { _ in emit("Resigned", 0) }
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
  if op == "appMenu" {
    AppMenu.shared.install(cmd)
    return
  }
  if op == "sidebarClock" {
    sidebarClock.run(cmd)
    return
  }
  if desktopService(op, cmd, window) { return }
  if smokeReader(op, cmd, windows[id]?.window ?? window) { return }
  if op == "window" && mainId == nil {
    mainId = id
    shortcuts = cmd["shortcuts"] as? [String: String] ?? [:]
    window.contentMinSize = NSSize(width: cmd.number("minWidth"), height: cmd.number("minHeight"))
    if let shell = content.superview { Vibrancy.show(cmd["translucent"] as? Bool == true, in: shell) }
    placeOnActiveScreen(window)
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
      _ in
      size()
      // Its anchor moved with the window.
      toast.place()
    }
    Leaving.install(window, id)
    _ = center.addObserver(forName: NSWindow.didMoveNotification, object: window, queue: nil) { _ in
      size()
    }
    for (name, tag, field, value) in [
      (NSWindow.didBecomeKeyNotification, "Key", "active", true),
      (NSWindow.didResignKeyNotification, "Key", "active", false),
      (NSWindow.didEnterFullScreenNotification, "FullScreen", "value", true),
      (NSWindow.didExitFullScreenNotification, "FullScreen", "value", false),
      (NSWindow.didMiniaturizeNotification, "Minimized", "value", true),
      (NSWindow.didDeminiaturizeNotification, "Minimized", "value", false),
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
    if op == "bounds" {
      followWindow(surface)
      toast.place()
    }
    return
  }
  if op == "stack" {
    // A page the engine shows full screen is out of its window until it is back.
    if pageViews.holdsStack(id, cmd) { return }
    let parent = id == mainId ? content : windows[id]?.window.contentView
    let order: [NSView] = (cmd["pages"] as? [Int] ?? []).compactMap { key in
      if let surface = surfaces[key] { return surface }
      return pageViews.view(key)
    }
    if id != mainId { windows[id]?.promotesOnZoom = (cmd["little"] as? Bool == true) }
    // Restacking an unchanged page tree detaches live Metal layers and
    // page views from their window, interrupting the display link.
    if let parent, !parent.subviews.elementsEqual(order, by: { $0 === $1 }) {
      parent.subviews = order
      WindowTree.changed(parent.window)
    }
    return
  }
  guard id == mainId else {
    pageViews.receive(cmd)
    if op == "bounds" {
      if let page = pageViews.view(id) { followWindow(page) }
      toast.place()
    }
    return
  }
  switch op {
  case "toast":
    toast.update(cmd)
    if ProcessInfo.processInfo.environment["BARK_TRIAL_SMOKE"] == "1" {
      FileHandle.standardOutput.write(Data("toast \(toast.probe())\n".utf8))
    }

  // The shell's own view is Rune's window view, under every page and surface. A page or a
  // dismissed overlay keeps the keyboard until the window gives it back.
  case "focusShell": window.makeFirstResponder(content.superview)
  case "show":
    // As every other window of Bark's is shown (`apply`): in front of the other apps too.
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  case "focusWindow": window.makeKeyAndOrderFront(nil)
  case "translucent":
    if let shell = content.superview { Vibrancy.show(cmd["value"] as? Bool == true, in: shell) }
  case "scheme":
    themeAppearance = NSAppearance(named: cmd["dark"] as? Bool == true ? .darkAqua : .aqua)
    Vibrancy.follow()
  case "close": Leaving.close(window)
  case "terminate": Leaving.answer(cmd["value"] as? Bool == true)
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
