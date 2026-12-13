import AppKit
import QuartzCore

public typealias RuneDriver =
  @convention(c) (
    Int32, UnsafeMutableRawPointer, UnsafePointer<CChar>, Float, Float, Float, UnsafePointer<CChar>
  ) -> Double
var driver: RuneDriver!
var surfaces = [Int: SurfaceView]()

@_cdecl("bark_wake")
public func wake(_ id: Int32) {
  DispatchQueue.main.async { surfaces[Int(id)]?.invalidate() }
}

private protocol SurfaceClock: AnyObject {
  var isPaused: Bool { get set }
  func invalidate()
}
@available(macOS 14.0, *)
extension CAMetalDisplayLink: SurfaceClock {}

final class SurfaceView: NSView {
  private static let smoke = ProcessInfo.processInfo.environment["BARK_TRIAL_SMOKE"] == "1"
  let id: Int
  private let metal = SurfaceLayer()
  private var pending = false
  private var configuredSize = CGSize.zero
  private var configuredScale: CGFloat?
  private var configuredHz = 0
  private lazy var intro = IntroEffects()
  private var timing: FrameTiming? { didSet { metal.timing = timing } }
  private var closed = false
  // A dismissed overlay can stay in the stack while its exit completes.
  private var passThrough = false
  override func hitTest(_ point: NSPoint) -> NSView? {
    passThrough ? nil : super.hitTest(point)
  }
  private var timer: DispatchWorkItem?
  private var link: SurfaceClock?
  private var tracking: NSTrackingArea?
  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  override var isOpaque: Bool { false }

  init(_ id: Int) {
    self.id = id
    super.init(frame: NSRect(x: 0, y: 0, width: 1, height: 1))
    metal.isOpaque = false
    layer = metal
    wantsLayer = true
    call("create", 1, 1)
    updateMotion()
  }
  required init?(coder: NSCoder) { nil }

  @discardableResult private func call(
    _ op: String, _ x: CGFloat = 0, _ y: CGFloat = 0, _ data: String = "", _ scalar: CGFloat? = nil
  ) -> Double {
    if closed { return -1 }
    let scale = scalar ?? window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    return driver(
      Int32(id), Unmanaged.passUnretained(metal).toOpaque(), op, Float(x), Float(y), Float(scale),
      data)
  }
  func updateMotion() {
    intro.reduceMotion(metal)
    if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
      metal.removeAnimation(forKey: "paletteExit")
    }
    call(
      "motion", 0, 0, NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? "reduce" : "full")
  }
  func dispose() {
    timer?.cancel()
    timing?.finish()
    timing = nil
    link?.invalidate()
    link = nil
    call("dispose")
    closed = true
    removeFromSuperview()
  }
  func invalidate() {
    // An active display link already owes us a frame. Drawing again from a
    // worker wake here can exhaust Metal's drawables and block the main queue.
    guard !closed, window != nil, !isHidden, !fadingPalette else { return }
    guard !pending else { return }
    let resize = configuredSize != bounds.size || configuredScale != window?.backingScaleFactor
    guard
      resize || link?.isPaused != false
        || configuredHz != (window?.screen?.maximumFramesPerSecond ?? 0)
    else { return }
    pending = true
    DispatchQueue.main.async { [weak self] in self?.requestFrame() }
  }
  private func requestFrame() {
    pending = false
    guard !closed, let window, !isHidden, !fadingPalette, bounds.width > 0, bounds.height > 0
    else { return }
    // A Metal display link owns its drawable queue. Release that queue before
    // Rune reconfigures the swap chain. Coalesce layout changes in one turn.
    let hz = window.screen?.maximumFramesPerSecond ?? 0
    if bounds.size != configuredSize || window.backingScaleFactor != configuredScale
      || hz != configuredHz
    {
      configuredHz = hz
      link?.invalidate()
      link = nil
      configuredSize = bounds.size
      configuredScale = window.backingScaleFactor
      call("resize", bounds.width, bounds.height)
      metal.isOpaque = false
    }
    // The smoke harness needs to advance pending input even when covered.
    // In production sleep until AppKit reports the window is visible.
    guard Self.smoke || window.occlusionState.contains(.visible) else { return }
    if #available(macOS 14.0, *), window.occlusionState.contains(.visible) {
      resumeFrames()
    } else {
      // Occlusion can change between a worker wake and this turn. Never use
      // nextDrawable directly while a display link owns this layer's queue.
      link?.invalidate()
      link = nil
      requestFallback()
    }
  }
  // On macOS 13 (and when exercising a covered window), nextDrawable can
  // block for an entire refresh. Keep one request in flight and fold any
  // input that arrives while waiting into that frame.
  private func requestFallback() {
    pending = true
    let start = CACurrentMediaTime()
    metal.allowsNextDrawableTimeout = true
    metal.acquireFallback { [weak self] drawable in
      guard let self else { return }
      self.pending = false
      guard !self.closed, let window = self.window, !self.isHidden, !self.fadingPalette else {
        return
      }
      if let timing = self.timing {
        timing.longestFallbackWait = max(timing.longestFallbackWait, CACurrentMediaTime() - start)
      }
      if #available(macOS 14.0, *), window.occlusionState.contains(.visible) {
        self.invalidate()
        return
      }
      guard Self.smoke || window.occlusionState.contains(.visible) else { return }
      guard let drawable, self.bounds.size == self.configuredSize,
        window.backingScaleFactor == self.configuredScale,
        self.configuredHz == (window.screen?.maximumFramesPerSecond ?? 0)
      else {
        self.invalidate()
        return
      }
      self.metal.scheduled = drawable
      defer { self.metal.scheduled = nil }
      self.drawFrame(fallbackStart: start)
    }
  }
  private func resumeFrames() {
    if #available(macOS 14.0, *) {
      if link == nil {
        let display = CAMetalDisplayLink(metalLayer: metal)
        display.delegate = self
        display.preferredFrameLatency = 1
        if configuredHz > 0 {
          let maximum = Float(configuredHz)
          display.preferredFrameRateRange = CAFrameRateRange(
            minimum: maximum, maximum: maximum, preferred: maximum)
        }
        display.add(to: .main, forMode: .common)
        link = display
      }
      link?.isPaused = false
    }
  }
  private func drawFrame(target: Double = 0, fallbackStart: Double = 0) {
    timer?.cancel()
    guard !closed, window != nil, !isHidden, bounds.width > 0, bounds.height > 0 else {
      link?.isPaused = true
      return
    }
    let start = timing == nil ? 0 : CACurrentMediaTime()
    let delay = call("frame", target > 0 ? target - CACurrentMediaTime() : 0)
    timing?.record(CACurrentMediaTime() - start, target: target, continuous: delay == 0)
    if !passThrough && metal.opacity == 0 {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      metal.removeAnimation(forKey: "paletteExit")
      metal.opacity = 1
      CATransaction.commit()
    }
    if delay != 0 { link?.isPaused = true }
    if delay > 0 || (delay == 0 && link == nil) {
      let work = DispatchWorkItem { [weak self] in self?.invalidate() }
      timer = work
      let period = 1 / Double(max(60, configuredHz))
      let remaining = delay > 0 ? delay : max(0, period - (CACurrentMediaTime() - fallbackStart))
      DispatchQueue.main.asyncAfter(deadline: .now() + remaining, execute: work)
    }
  }
  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    let center = NotificationCenter.default
    for name in [
      NSWindow.didChangeOcclusionStateNotification, NSWindow.didChangeScreenNotification,
    ] {
      center.removeObserver(self, name: name, object: nil)
      if let window {
        center.addObserver(self, selector: #selector(displayChanged), name: name, object: window)
      }
    }
    displayChanged()
  }
  @objc private func displayChanged() {
    link?.isPaused = true
    timer?.cancel()
    invalidate()
  }
  override func viewDidChangeBackingProperties() {
    super.viewDidChangeBackingProperties()
    invalidate()
  }
  override func setFrameSize(_ size: NSSize) {
    super.setFrameSize(size)
    invalidate()
  }
  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let tracking { removeTrackingArea(tracking) }
    let area = NSTrackingArea(
      rect: .zero,
      options: [.activeInKeyWindow, .mouseMoved, .mouseEnteredAndExited, .inVisibleRect],
      owner: self, userInfo: nil)
    addTrackingArea(area)
    tracking = area
  }
  private func pointer(_ op: String, _ e: NSEvent) {
    let p = convert(e.locationInWindow, from: nil)
    if op == "wheel" {
      call(op, p.x, p.y, "", e.scrollingDeltaY * (e.hasPreciseScrollingDeltas ? 1 : 20))
    } else if call(op, p.x, p.y) == 1 && op == "down" {
      if e.clickCount == 2 { window?.zoom(nil) } else { window?.performDrag(with: e) }
      call("up", p.x, p.y)
    }
    invalidate()
  }
  override func mouseMoved(with event: NSEvent) { pointer("move", event) }
  override func mouseEntered(with event: NSEvent) { pointer("move", event) }
  override func mouseExited(with event: NSEvent) {
    call("leave")
    invalidate()
  }
  override func mouseDragged(with event: NSEvent) { pointer("move", event) }
  override func mouseDown(with event: NSEvent) {
    window?.makeFirstResponder(self)
    pointer("move", event)
    pointer("down", event)
  }
  override func mouseUp(with event: NSEvent) { pointer("up", event) }
  override func rightMouseDown(with event: NSEvent) { pointer("rightDown", event) }
  override func rightMouseUp(with event: NSEvent) { pointer("rightUp", event) }
  override func scrollWheel(with event: NSEvent) { pointer("wheel", event) }
  private var marked = NSRange(location: NSNotFound, length: 0)
  private var markedSelection = NSRange(location: NSNotFound, length: 0)
  private var commandKey = false

  override func resignFirstResponder() -> Bool {
    if hasMarkedText() {
      unmarkText()
      inputContext?.discardMarkedText()
    }
    return super.resignFirstResponder()
  }

  override func doCommand(by selector: Selector) { commandKey = true }

  override func keyDown(with event: NSEvent) {
    let mods = event.modifierFlags
    let bits =
      (mods.contains(.command) ? 1 : 0) | (mods.contains(.shift) ? 2 : 0)
      | (mods.contains(.option) ? 4 : 0) | (mods.contains(.control) ? 8 : 0)
    let named: [UInt16: String] = [
      36: "Enter", 76: "Enter", 53: "Escape", 51: "Backspace", 117: "Delete", 48: "Tab",
      123: "ArrowLeft", 124: "ArrowRight", 125: "ArrowDown", 126: "ArrowUp", 115: "Home",
      119: "End",
    ]
    if mods.intersection([.command, .control]).isEmpty && call("hasField") == 1 {
      commandKey = false
      interpretKeyEvents([event])
      if !commandKey { return }
    }
    if mods.contains(.command), event.charactersIgnoringModifiers == "v" {
      if let text = NSPasteboard.general.string(forType: .string) { call("paste", 0, 0, text) }
    } else if let key = named[event.keyCode] ?? event.characters, !key.isEmpty {
      call("key", CGFloat(bits), 0, key)
    }
    invalidate()
  }

  // Opening a page can synchronously launch its WebKit process. The palette
  // only changes opacity on exit, so let Core Animation fade its last frame.
  // Keep the layer transparent until the next overlay submits a fresh frame.
  private var fadingPalette = false
  private func fadePalette(_ duration: Double) {
    guard !isHidden, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
    fadingPalette = true
    link?.isPaused = true
    timer?.cancel()
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = metal.presentation()?.opacity ?? 1
    fade.toValue = 0
    fade.duration = duration
    fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
    fade.matchDisplay(window?.screen)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    metal.opacity = 0
    metal.add(fade, forKey: "paletteExit")
    CATransaction.commit()
  }

  func receive(_ op: String, _ cmd: Object) {
    switch op {
    case "bounds": frame = cmd.rect
    case "visible":
      isHidden = cmd["value"] as? Bool == false
      if isHidden {
        link?.isPaused = true
        timer?.cancel()
      }
    case "focus": window?.makeFirstResponder(self)
    case "control":
      guard let action = cmd["action"] as? String else { return }
      if action == "introSound" {
        intro.sound(cmd["data"] as? String ?? "")
        return
      }
      if action == "measure" {
        if Self.smoke,
          let name = cmd["data"] as? String
        {
          timing?.finish()
          timing = FrameTiming(name, hz: window?.screen?.maximumFramesPerSecond ?? 0)
        }
        return
      }
      if action == "introPhase" {
        let phase = cmd["data"] as? String ?? ""
        if Self.smoke {
          timing?.finish()
          timing =
            phase.isEmpty
            ? nil : FrameTiming(phase, hz: window?.screen?.maximumFramesPerSecond ?? 0)
        }
        intro.phase(
          phase, on: metal, replay: cmd["replay"] as? Bool == true, screen: window?.screen,
          duration: cmd["duration"] as? Double ?? 0.8)
        return
      }
      if action == "hitTest" {
        passThrough = cmd["data"] as? String == "pass"
        if !passThrough {
          fadingPalette = false
        } else if let duration = cmd["duration"] as? Double {
          fadePalette(duration)
        }
        return
      }
      if Self.smoke && action == "testCompose" {
        let missing = NSRange(location: NSNotFound, length: 0)
        setMarkedText("かな", selectedRange: NSRange(location: 2, length: 0), replacementRange: missing)
        return
      }
      if Self.smoke && action == "testCommit" {
        guard hasMarkedText() else { return }
        insertText("仮名🌲", replacementRange: markedRange())
        return
      }
      // Synthetic pointer input may arrive in the same pipe batch as its target.
      if action == "click" || action == "step" {
        guard Self.smoke else { return }
      }
      call(action, 0, 0, cmd["data"] as? String ?? "")
    case "dispose":
      dispose()
      surfaces.removeValue(forKey: id)
      return
    default: return
    }
    invalidate()
  }
}

@available(macOS 14.0, *)
extension SurfaceView: CAMetalDisplayLinkDelegate {
  func metalDisplayLink(_ link: CAMetalDisplayLink, needsUpdate update: CAMetalDisplayLink.Update) {
    guard !closed, link === self.link, !link.isPaused, !pending else { return }
    let drawable = update.drawable
    // A resize can race with a drawable already queued at the previous size.
    guard drawable.texture.width == Int(metal.drawableSize.width),
      drawable.texture.height == Int(metal.drawableSize.height)
    else { return }
    metal.scheduled = drawable
    defer { metal.scheduled = nil }
    drawFrame(target: update.targetPresentationTimestamp)
  }
}

extension SurfaceView: NSTextInputClient {
  private func plain(_ value: Any) -> String {
    (value as? NSAttributedString)?.string ?? (value as? String ?? "")
  }
  private func replace(_ range: NSRange) {
    if range.location != NSNotFound && range != marked {
      call("replace", CGFloat(range.location), CGFloat(NSMaxRange(range)))
    }
  }
  func insertText(_ value: Any, replacementRange range: NSRange) {
    let text = plain(value)
    replace(range)
    if hasMarkedText() || range.location != NSNotFound {
      call("commit", 0, 0, text)
    } else {
      call("key", 0, 0, text)
    }
    marked = NSRange(location: NSNotFound, length: 0)
    invalidate()
  }
  func setMarkedText(
    _ value: Any, selectedRange selection: NSRange, replacementRange range: NSRange
  ) {
    let text = plain(value)
    replace(range)
    let start =
      range.location != NSNotFound
      ? range.location : (hasMarkedText() ? marked.location : selectedRange().location)
    marked = NSRange(location: text.isEmpty ? NSNotFound : start, length: text.utf16.count)
    let offset =
      selection.location == NSNotFound ? marked.length : min(selection.location, marked.length)
    let length = min(selection.length, marked.length - offset)
    markedSelection = NSRange(location: start + offset, length: length)
    call("mark", CGFloat(offset), CGFloat(offset + length), text)
    invalidate()
  }
  func unmarkText() {
    guard hasMarkedText() else { return }
    marked = NSRange(location: NSNotFound, length: 0)
    call("unmark")
    invalidate()
  }
  func hasMarkedText() -> Bool { marked.length > 0 }
  func markedRange() -> NSRange { marked }
  func selectedRange() -> NSRange {
    if hasMarkedText() { return markedSelection }
    let start = Int(call("start"))
    return NSRange(location: start, length: max(0, Int(call("end")) - start))
  }
  func validAttributesForMarkedText() -> [NSAttributedString.Key] { [] }
  func attributedSubstring(forProposedRange range: NSRange, actualRange: NSRangePointer?)
    -> NSAttributedString?
  { nil }
  func characterIndex(for point: NSPoint) -> Int { NSNotFound }
  func firstRect(forCharacterRange range: NSRange, actualRange: NSRangePointer?) -> NSRect {
    actualRange?.pointee = NSRange(location: selectedRange().location, length: 0)
    let rect = NSRect(
      x: call("caretX"), y: call("caretY"), width: 1, height: max(14, call("caretHeight")))
    return window?.convertToScreen(convert(rect, to: nil)) ?? .zero
  }
}
