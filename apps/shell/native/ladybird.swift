import AppKit
import QuartzCore

// Ladybird pages beside Chromium and WebKit in Bark's window (experimental, `BARK_LADYBIRD=1`).
//
// A Ladybird page here is a view that hosts the CoreAnimation context Ladybird's Compositor draws the page into,
// found by the context's ID. Everything else about the page is in `BarkLadybird`, Bark's host for Ladybird's Hub
// (`native/ladybird/BarkLadybird.cpp`), a child process this addon starts and talks to in JSON lines. Bark talks to
// this file on a channel of its own (`embedded-webkit.c`), apart from WebKit's: its own commands, events and request
// serials. Its pages stack in a window beside WebKit's, each engine ordering its own (`stack`).
//
// Each of Bark's website data stores gets a host of its own, with its own Ladybird profile folder, so profiles never
// share cookies or storage. A profile kept in memory gets a host on a temporary folder, removed when it ends.

/// The context's ID is not public API, so the class is looked up and checked before use, as Ladybird's own UI does.
let layerHostClass: CALayer.Type? = {
  guard let found = NSClassFromString("CALayerHost") as? CALayer.Type,
    found.instancesRespond(to: NSSelectorFromString("setContextId:"))
  else { return nil }
  return found
}()

/// Ladybird's modifier bits (`Web::UIEvents::KeyModifier`): Alt, Ctrl, Shift, Super.
func ladybirdModifiers(_ flags: NSEvent.ModifierFlags) -> Int {
  var bits = 0
  if flags.contains(.option) { bits |= 1 }
  if flags.contains(.control) { bits |= 2 }
  if flags.contains(.shift) { bits |= 4 }
  if flags.contains(.command) { bits |= 8 }
  return bits
}

/// Ladybird's mouse button bits (`Web::UIEvents::MouseButton`), from AppKit's button number.
func ladybirdButton(_ number: Int) -> Int {
  switch number {
  case 0: return 1
  case 1: return 2
  case 2: return 4
  case 3: return 8
  case 4: return 16
  default: return 0
  }
}

func ladybirdButtons() -> Int {
  let pressed = NSEvent.pressedMouseButtons
  return (0..<5).reduce(0) { bits, number in
    pressed & (1 << number) != 0 ? bits | ladybirdButton(number) : bits
  }
}

final class LadybirdPage: NSView {
  let id: Int
  let container = WebSurface()
  /// The store whose host shows the page, and whether that host has made its view yet.
  let store: String
  var ready = false
  /// The page's host ended under it. The next navigation makes the view again, in a new host.
  var orphaned = false
  /// The last address the page committed, which a reload in a new host loads.
  var url: String?
  var host: CALayer?
  var cursor = NSCursor.arrow

  init(_ id: Int, store: String) {
    self.id = id
    self.store = store
    super.init(frame: NSRect(x: 0, y: 0, width: 900, height: 700))
    wantsLayer = true
    layer?.masksToBounds = true
    layer?.backgroundColor = NSColor.white.cgColor
    container.addSubview(self)
  }

  required init?(coder: NSCoder) { fatalError("Not from a nib") }

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

  func show(context: UInt32) {
    host?.removeFromSuperlayer()
    host = nil
    guard context != 0, let layerHostClass, let layer else { return }
    let made = layerHostClass.init()
    made.anchorPoint = .zero
    made.setValue(NSNumber(value: context), forKey: "contextId")
    made.actions = ["bounds": NSNull(), "position": NSNull(), "hidden": NSNull()]
    made.frame = layer.bounds
    layer.addSublayer(made)
    host = made
  }

  override func layout() {
    super.layout()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    host?.frame = layer?.bounds ?? .zero
    CATransaction.commit()
  }

  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    ladybird.send(["op": "scale", "id": id, "value": window?.backingScaleFactor ?? 2])
  }

  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    for area in trackingAreas { removeTrackingArea(area) }
    addTrackingArea(
      NSTrackingArea(
        rect: .zero,
        options: [.mouseMoved, .mouseEnteredAndExited, .activeInKeyWindow, .inVisibleRect, .cursorUpdate],
        owner: self))
  }

  override func cursorUpdate(with event: NSEvent) { cursor.set() }

  func mouse(_ kind: String, _ event: NSEvent, button: Int = 0, fields: Object = [:]) {
    let point = convert(event.locationInWindow, from: nil)
    let screen = NSEvent.mouseLocation
    var command: Object = [
      "op": "mouse", "id": id, "kind": kind, "x": point.x, "y": point.y, "screenX": screen.x,
      "screenY": (NSScreen.screens.first?.frame.height ?? 0) - screen.y, "button": button,
      "buttons": ladybirdButtons(), "modifiers": ladybirdModifiers(event.modifierFlags),
    ]
    command.merge(fields) { _, new in new }
    ladybird.send(command)
  }

  override func mouseDown(with event: NSEvent) {
    window?.makeFirstResponder(self)
    mouse("down", event, button: 1, fields: ["clicks": event.clickCount])
  }
  override func rightMouseDown(with event: NSEvent) {
    mouse("down", event, button: 2, fields: ["clicks": event.clickCount])
  }
  override func otherMouseDown(with event: NSEvent) {
    mouse("down", event, button: ladybirdButton(event.buttonNumber), fields: ["clicks": event.clickCount])
  }
  override func mouseUp(with event: NSEvent) {
    mouse("up", event, button: 1, fields: ["clicks": event.clickCount])
  }
  override func rightMouseUp(with event: NSEvent) {
    mouse("up", event, button: 2, fields: ["clicks": event.clickCount])
  }
  override func otherMouseUp(with event: NSEvent) {
    mouse("up", event, button: ladybirdButton(event.buttonNumber), fields: ["clicks": event.clickCount])
  }
  override func mouseMoved(with event: NSEvent) { mouse("move", event) }
  override func mouseDragged(with event: NSEvent) { mouse("move", event) }
  override func rightMouseDragged(with event: NSEvent) { mouse("move", event) }
  override func otherMouseDragged(with event: NSEvent) { mouse("move", event) }
  override func mouseExited(with event: NSEvent) { mouse("leave", event) }
  override func scrollWheel(with event: NSEvent) {
    mouse(
      "wheel", event,
      fields: [
        "dx": event.scrollingDeltaX, "dy": event.scrollingDeltaY,
        "precise": event.hasPreciseScrollingDeltas,
      ])
  }

  func key(_ kind: String, _ event: NSEvent) {
    ladybird.send([
      "op": "key", "id": id, "kind": kind, "keyCode": Int(event.keyCode),
      "chars": event.characters ?? "", "charsIgnoringModifiers": event.charactersIgnoringModifiers ?? "",
      "modifiers": ladybirdModifiers(event.modifierFlags), "repeat": event.isARepeat,
    ])
  }
  override func keyDown(with event: NSEvent) { key("down", event) }
  override func keyUp(with event: NSEvent) { key("up", event) }
  override func becomeFirstResponder() -> Bool {
    ladybird.send(["op": "focus", "id": id])
    return true
  }
  override func resignFirstResponder() -> Bool {
    ladybird.send(["op": "blur", "id": id])
    return true
  }

  func dispose() {
    host?.removeFromSuperlayer()
    container.removeFromSuperview()
    removeFromSuperview()
  }
}

let ladybirdCursors: [String: NSCursor] = [
  "text": .iBeam, "pointer": .pointingHand, "crosshair": .crosshair, "ew-resize": .resizeLeftRight,
  "ns-resize": .resizeUpDown, "grab": .openHand, "grabbing": .closedHand, "not-allowed": .operationNotAllowed,
]

/// Writes command lines to a host off the main thread, so a host that stops reading never stalls Bark's window.
/// Pointer moves are dropped while too many lines wait, and a host that falls hopelessly behind is ended.
final class LadybirdWriter {
  private let queue = DispatchQueue(label: "bark.ladybird.writer")
  private let handle: FileHandle
  private let lock = NSLock()
  private var waiting = 0
  private let failed: () -> Void

  init(_ handle: FileHandle, failed: @escaping () -> Void) {
    self.handle = handle
    self.failed = failed
  }

  func write(_ line: Data, droppable: Bool) {
    lock.lock()
    if droppable && waiting > 64 {
      lock.unlock()
      return
    }
    if waiting > 4096 {
      lock.unlock()
      failed()
      return
    }
    waiting += 1
    lock.unlock()
    queue.async { [self] in
      do {
        try handle.write(contentsOf: line)
      } catch {
        DispatchQueue.main.async(execute: failed)
      }
      lock.lock()
      waiting -= 1
      lock.unlock()
    }
  }

  func close() {
    queue.async { [handle] in try? handle.close() }
  }
}

/// One `BarkLadybird` child and its Hub, for one website data store.
final class LadybirdHost {
  enum State { case starting, started, stopped }

  let store: String
  let folder: URL
  let temporary: Bool
  var state = State.stopped
  private var process: Process?
  private var writer: LadybirdWriter?
  private var pending = Data()
  /// Requests sent and not yet answered, so a host that ends can fail them.
  var requests = Set<Int>()
  /// Recent starts that ended before the host was ready. Too many in a row stop Bark trying.
  private var failedStarts = [Date]()
  /// What waits for the child to have gone, such as removing its folder.
  private var afterStop = [() -> Void]()

  init(store: String, folder: URL, temporary: Bool) {
    self.store = store
    self.folder = folder
    self.temporary = temporary
  }

  var disabled: Bool {
    failedStarts.filter { $0.timeIntervalSinceNow > -30 }.count >= 3
  }

  func start(_ executable: String) -> String? {
    guard state == .stopped else { return nil }
    if disabled { return "Ladybird keeps failing to start" }
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    } catch {
      return "Cannot make Ladybird's profile folder: \(error.localizedDescription)"
    }
    let child = Process()
    child.executableURL = URL(fileURLWithPath: executable)
    child.arguments = [folder.path]
    let stdin = Pipe()
    let stdout = Pipe()
    child.standardInput = stdin
    child.standardOutput = stdout
    child.terminationHandler = { [weak self] ended in
      DispatchQueue.main.async {
        guard let self, self.process === ended else { return }
        self.ended()
      }
    }
    stdout.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let data = handle.availableData
      if data.isEmpty { handle.readabilityHandler = nil }
      DispatchQueue.main.async { self?.read(data) }
    }
    do {
      try child.run()
    } catch {
      stdout.fileHandleForReading.readabilityHandler = nil
      failedStarts.append(Date())
      return "Cannot start Ladybird: \(error.localizedDescription)"
    }
    process = child
    state = .starting
    writer = LadybirdWriter(stdin.fileHandleForWriting) { [weak self] in self?.stop() }
    return nil
  }

  func send(_ command: Object) {
    guard state != .stopped, let writer, var line = try? JSONSerialization.data(withJSONObject: command)
    else { return }
    line.append(10)
    let droppable = command["op"] as? String == "mouse" && command["kind"] as? String == "move"
    writer.write(line, droppable: droppable)
  }

  /// Ends the child, then does `then`. Its pages and requests fail when it has gone (`ended`).
  func stop(then: (() -> Void)? = nil) {
    if let then {
      if state == .stopped { return then() }
      afterStop.append(then)
    }
    guard let process, process.isRunning else {
      if state != .stopped { ended() }
      return
    }
    writer?.close()
    process.terminate()
  }

  private func ended() {
    if state == .starting { failedStarts.append(Date()) }
    state = .stopped
    process = nil
    writer?.close()
    writer = nil
    pending.removeAll()
    if temporary { try? FileManager.default.removeItem(at: folder) }
    ladybird.hostEnded(self)
    for then in afterStop { then() }
    afterStop.removeAll()
  }

  private func read(_ data: Data) {
    pending.append(data)
    var start = pending.startIndex
    while let end = pending[start...].firstIndex(of: 10) {
      let line = pending[start..<end]
      start = pending.index(after: end)
      guard let event = try? JSONSerialization.jsonObject(with: line) as? Object else { continue }
      if event["_tag"] as? String == "Started" {
        state = .started
        failedStarts.removeAll()
        continue
      }
      if event["_tag"] as? String == "Result", let serial = event["id"] as? Int {
        requests.remove(serial)
      }
      ladybird.forward(event)
    }
    pending.removeSubrange(pending.startIndex..<start)
  }
}

/// Bark's Ladybird hosts, one for each website data store, and their pages.
final class Ladybird {
  var executable: String?
  var root: URL?
  var hosts = [String: LadybirdHost]()
  var pages = [Int: LadybirdPage]()
  /// The stores each Bark profile has used, so that retiring the profile ends their hosts.
  var storesOfProfile = [String: Set<String>]()

  /// A store's host: on disk for a persistent store, in a temporary folder for a profile kept in memory.
  func host(_ store: String) -> LadybirdHost? {
    if let found = hosts[store] { return found }
    guard let root else { return nil }
    let temporary = store.hasPrefix("memory-")
    let safe = String(store.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) ? Character($0) : "-" })
    let folder =
      temporary
      ? FileManager.default.temporaryDirectory.appendingPathComponent("bark-ladybird-\(safe)-\(UUID().uuidString)")
      : root.appendingPathComponent(safe, isDirectory: true)
    let made = LadybirdHost(store: store, folder: folder, temporary: temporary)
    hosts[store] = made
    return made
  }

  /// A store's host, started if it is not running. The message says why it could not start.
  func running(_ store: String) -> (LadybirdHost?, String?) {
    guard let executable, let found = host(store) else { return (nil, "Ladybird has not been set up") }
    return (found, found.start(executable))
  }

  static func storeOf(_ cmd: Object) -> String {
    if let store = cmd["store"] as? String { return store }
    return "memory-" + (cmd["profile"] as? String ?? "ui")
  }

  /// The layer and cursor stay here. Everything else is Bark's.
  func forward(_ event: Object) {
    let id = event["id"] as? Int ?? 0
    switch event["_tag"] as? String {
    case "Layer":
      pages[id]?.show(context: (event["context"] as? NSNumber)?.uint32Value ?? 0)
    case "Cursor":
      guard let page = pages[id] else { return }
      page.cursor = ladybirdCursors[event["cursor"] as? String ?? ""] ?? .arrow
      if let window = page.window,
        page.bounds.contains(page.convert(window.mouseLocationOutsideOfEventStream, from: nil))
      {
        page.cursor.set()
      }
    case "Ready":
      guard let page = pages[id] else { return }
      // A view made again after its host ended is the same page to Bark, which has already heard it is ready.
      if page.ready { return }
      page.ready = true
      emitLadybird(event)
    case "Commit", "InPage":
      pages[id]?.url = event["url"] as? String
      emitLadybird(event)
    default:
      emitLadybird(event)
    }
  }

  /// A host ended: its requests fail, pages Bark is still waiting on fail, and the rest crash, to be made again in
  /// a new host when Bark next navigates them.
  func hostEnded(_ host: LadybirdHost) {
    for serial in host.requests.sorted() {
      emitLadybird(["_tag": "Result", "id": serial, "value": NSNull(), "error": "Ladybird ended"])
    }
    host.requests.removeAll()
    for page in pages.values where page.store == host.store && !page.orphaned {
      page.orphaned = true
      page.show(context: 0)
      if page.ready {
        emitLadybird(["_tag": "Crash", "id": page.id])
      } else {
        emitLadybird(["_tag": "Failed", "id": page.id, "message": "Ladybird ended before the page was ready"])
      }
    }
  }

  func send(_ command: Object) {
    guard let id = command["id"] as? Int, let page = pages[id], !page.orphaned else { return }
    hosts[page.store]?.send(command)
  }

  private func reply(_ serial: Int, error: String? = nil) {
    var result: Object = ["_tag": "Result", "id": serial, "value": NSNull()]
    if let error { result["error"] = error }
    emitLadybird(result)
  }

  /// A request about a whole store (`clear`, `cookies`, `setCookies`), which carries a serial and no page.
  private func request(_ op: String, _ serial: Int, _ cmd: Object) {
    let store = Ladybird.storeOf(cmd)
    switch op {
    case "clear" where cmd["origin"] == nil && cmd["cache"] as? Bool != true:
      // Ladybird's Hub cannot clear website data while it runs, so the host ends and its folder goes. Its pages
      // crash and load again, signed out, in a new host.
      guard let found = hosts[store] ?? host(store) else { return reply(serial, error: "Ladybird has not been set up") }
      found.stop {
        if !found.temporary {
          do {
            try FileManager.default.removeItem(at: found.folder)
          } catch let error as CocoaError where error.code == .fileNoSuchFile {
          } catch {
            return self.reply(serial, error: "Cannot remove Ladybird's data: \(error.localizedDescription)")
          }
        }
        self.reply(serial)
      }
    default:
      // What Ladybird cannot do yet fails, rather than seeming done.
      reply(serial, error: "Ladybird cannot do \(op) yet")
    }
  }

  func apply(_ cmd: Object) {
    guard let op = cmd["op"] as? String else { return }
    let command = cmd
    if let serial = cmd["serial"] as? Int, cmd["id"] as? Int ?? 0 == 0 {
      return request(op, serial, command)
    }
    let id = cmd["id"] as? Int ?? 0
    switch op {
    case "start":
      executable = cmd["executable"] as? String
      if let profile = cmd["profile"] as? String { root = URL(fileURLWithPath: profile, isDirectory: true) }
      return
    case "shutdown":
      // Bark lets go of Ladybird: every page goes, and every host ends.
      for page in pages.values { page.dispose() }
      pages.removeAll()
      for host in hosts.values { host.stop() }
      hosts.removeAll()
      storesOfProfile.removeAll()
      return
    case "retire":
      guard let profile = cmd["profile"] as? String else { return }
      for store in storesOfProfile.removeValue(forKey: profile) ?? [] {
        if pages.values.contains(where: { $0.store == store }) { continue }
        hosts.removeValue(forKey: store)?.stop()
      }
      return
    case "create":
      let store = Ladybird.storeOf(cmd)
      if let profile = cmd["profile"] as? String { storesOfProfile[profile, default: []].insert(store) }
      let page = LadybirdPage(id, store: store)
      pages[id] = page
      create(page, command)
      return
    default: break
    }
    guard let page = pages[id] else {
      if let serial = cmd["serial"] as? Int { reply(serial, error: "No such Ladybird page") }
      return
    }
    switch op {
    case "dispose":
      pages.removeValue(forKey: id)?.dispose()
    case "bounds":
      page.frame = cmd.rect
    case "visible":
      page.isHidden = !(cmd["value"] as? Bool ?? false)
    case "radius":
      page.layer?.cornerRadius = cmd.number("value")
      return
    case "focus":
      page.window?.makeFirstResponder(page)
      return
    case "navigate", "reload":
      if page.orphaned { return revive(page, command) }
    default: break
    }
    if page.orphaned {
      if let serial = cmd["serial"] as? Int { reply(serial, error: "Ladybird ended") }
      return
    }
    if let serial = cmd["serial"] as? Int { hosts[page.store]?.requests.insert(serial) }
    hosts[page.store]?.send(command)
  }

  private func create(_ page: LadybirdPage, _ cmd: Object) {
    let (found, failure) = running(page.store)
    guard let found, failure == nil else {
      page.orphaned = true
      emitLadybird(["_tag": "Failed", "id": page.id, "message": failure ?? "Ladybird is unavailable"])
      return
    }
    var command = cmd
    command["op"] = "create"
    command["id"] = page.id
    command["private"] = found.temporary
    command["scale"] = page.window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    found.send(command)
    let size = page.frame.size
    found.send(["op": "bounds", "id": page.id, "rect": ["x": 0, "y": 0, "width": size.width, "height": size.height]])
    found.send(["op": "visible", "id": page.id, "value": !page.isHidden])
  }

  /// Makes a page's view again in a new host and goes on with the navigation that found it gone.
  private func revive(_ page: LadybirdPage, _ cmd: Object) {
    let (found, failure) = running(page.store)
    guard let found, failure == nil else {
      emitLadybird(["_tag": "Crash", "id": page.id])
      return
    }
    page.orphaned = false
    create(page, ["store": page.store])
    var command = cmd
    if cmd["op"] as? String == "reload" || (cmd["offset"] as? Int ?? 0) != 0 {
      guard let url = page.url ?? cmd["url"] as? String else { return }
      command = ["op": "navigate", "id": page.id, "url": url]
    }
    found.send(command)
  }
}

let ladybird = Ladybird()

@_silgen_name("bark_emit_ladybird")
func barkEmitLadybird(_ json: UnsafePointer<CChar>)

func emitLadybird(_ event: Object) {
  guard let line = try? JSONSerialization.data(withJSONObject: event) else { return }
  String(decoding: line, as: UTF8.self).withCString(barkEmitLadybird)
}

/// Ladybird's channel: page commands, store requests, and `stack`, which orders Ladybird's own surfaces in the window
/// (`parent`), each with the holes it leaves for the Chromium views above it.
@_cdecl("bark_apply_ladybird")
public func barkApplyLadybird(_ json: UnsafePointer<CChar>, _ pointer: UnsafeMutableRawPointer?) -> Int32 {
  guard let cmd = try? JSONSerialization.jsonObject(with: Data(bytes: json, count: strlen(json))) as? Object,
    let op = cmd["op"] as? String
  else { return 0 }
  guard op == "stack" else {
    ladybird.apply(cmd)
    return 0
  }
  guard let pointer, let order = cmd["pages"] as? [Int] else { return 0 }
  let parent = Unmanaged<NSView>.fromOpaque(pointer).takeUnretainedValue()
  let surfaces = order.compactMap { ladybird.pages[$0]?.container }
  let mine = Set(ladybird.pages.values.map { ObjectIdentifier($0.container) })
  for case let surface as WebSurface in parent.subviews
  where mine.contains(ObjectIdentifier(surface)) && !surfaces.contains(surface) {
    surface.removeFromSuperview()
  }
  let holes = cmd["holes"] as? [[[Double]]] ?? []
  for (index, surface) in surfaces.enumerated() {
    surface.frame = parent.bounds
    surface.autoresizingMask = [.width, .height]
    surface.holes = (index < holes.count ? holes[index] : []).compactMap { hole in
      hole.count == 5
        ? Hole(rect: NSRect(x: hole[0], y: hole[1], width: hole[2], height: hole[3]), radius: hole[4])
        : nil
    }
    parent.addSubview(surface, positioned: .above, relativeTo: nil)
  }
  return 0
}
