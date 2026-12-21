import AppKit
import ImageIO
import QuartzCore

// Restart to Update without a gap on screen. The Bark being replaced keeps its window's last frame and
// where it was (`capture`), and a stand-in shows that frame (`bark_hold`, its own process of the old app's
// `Bark`) while the update installs and the new Bark starts, as the old one quits. The new Bark opens
// its window in the same position. Only the stand-in reads the image. Its progress indicator runs
// independently of both Barks, and it fades out over the live shell as soon as the shell can take input.
// The folder the shell names (`BARK_HANDOFF`) contains `frame.tiff`, `handoff.json` and `held`, the
// stand-in's process ID once its window is up.
//
// On macOS 15+, `CGWindowListCreateImage` returns `nil` without Screen Recording permission even for this
// process's own window. When it does, `capture` composites the window in-process from Rune's own Metal
// frame, each visible page's engine snapshot (Chromium DevTools / WebKit `takeSnapshot`), and the window's
// traffic lights — requiring no Screen Recording permission.

// `CGWindowListCreateImage` is ScreenCaptureKit's to do from macOS 15's SDK on, which needs the person's
// leave to record the screen even for a window of this app's own. This function needs none for a window of
// the process's own, so it is looked up as the capture runs, as the private ones `OwnApp.swift` uses are:
// should macOS drop it, the update restarts as it did before.
private typealias WindowImage = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?

private func windowImage(_ number: CGWindowID) -> CGImage? {
  guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage") else {
    return nil
  }
  let create = unsafeBitCast(symbol, to: WindowImage.self)
  return create(
    .null, CGWindowListOption.optionIncludingWindow.rawValue, number,
    CGWindowImageOption([.boundsIgnoreFraming, .bestResolution]).rawValue
  )?.takeRetainedValue()
}

/// Placement is all the new process needs. Older versions also saved a ripple origin.
struct Handed {
  let frame: NSRect
  let fullScreen: Bool

  static let freshFor: TimeInterval = 120

  init?(_ dir: String) {
    let folder = URL(fileURLWithPath: dir)
    guard
      let data = try? Data(contentsOf: folder.appendingPathComponent("handoff.json")),
      let saved = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let frame = saved["frame"] as? [Double], frame.count == 4,
      let at = saved["at"] as? Double,
      Date().timeIntervalSince1970 - at < Handed.freshFor
    else { return nil }
    self.frame = NSRect(x: frame[0], y: frame[1], width: frame[2], height: frame[3])
    self.fullScreen = saved["fullScreen"] as? Bool ?? false
  }
}

private func statusText(_ message: String) -> NSAttributedString {
  NSAttributedString(
    string: message,
    attributes: [.font: NSFont.systemFont(ofSize: 13, weight: .medium), .foregroundColor: NSColor.white])
}

/// Keep motion in Core Animation so neither a busy renderer nor a cold start can pause it.
private func updateStatus(
  reducedMotion: Bool, scale: CGFloat, entering: Bool = false, label: CATextLayer = CATextLayer()
) -> CALayer {
  let pill = CALayer()
  let text = statusText("Updating Bark…")
  let size = text.size()
  let inset: CGFloat = reducedMotion ? 16 : 38
  pill.bounds = CGRect(x: 0, y: 0, width: inset + ceil(size.width) + 16, height: 38)
  pill.cornerRadius = 19
  pill.backgroundColor = CGColor(gray: 0.12, alpha: 0.96)
  pill.borderColor = CGColor(gray: 1, alpha: 0.18)
  pill.borderWidth = 1 / scale
  pill.shadowOpacity = 0.2
  pill.shadowRadius = 8
  pill.shadowOffset = CGSize(width: 0, height: -2)
  label.alignmentMode = .center
  label.contentsScale = scale
  label.string = text
  label.frame = CGRect(x: inset, y: floor((38 - size.height) / 2), width: ceil(size.width), height: ceil(size.height))
  pill.addSublayer(label)
  if !reducedMotion {
    let ring = CAShapeLayer()
    ring.frame = CGRect(x: 15, y: 12, width: 14, height: 14)
    ring.path = CGPath(ellipseIn: ring.bounds.insetBy(dx: 1, dy: 1), transform: nil)
    ring.fillColor = nil
    ring.strokeColor = CGColor(gray: 1, alpha: 0.95)
    ring.strokeEnd = 0.72
    ring.lineCap = .round
    ring.lineWidth = 1.8
    let spin = CABasicAnimation(keyPath: "transform.rotation")
    // Core Animation's media clock is shared by the old window and the stand-in. Anchor both
    // rotations to the same epoch so spawning the stand-in never resets the spinner.
    spin.beginTime = 1
    spin.fromValue = 0
    spin.toValue = -2 * Double.pi
    spin.duration = 0.85
    spin.repeatCount = .infinity
    ring.add(spin, forKey: "spin")
    pill.addSublayer(ring)
  }
  if entering && !reducedMotion {
    let appear = CABasicAnimation(keyPath: "opacity")
    appear.fromValue = 0.45
    appear.toValue = 1
    appear.duration = 0.09
    pill.add(appear, forKey: "appear")
  }
  return pill
}

private final class UpdateCover: NSView {
  private let label = CATextLayer()

  // The installer signals the swap before asking macOS to launch. Keep the spinner running
  // through that wait, with no change in size or position as the message changes.
  func opening(reducedMotion: Bool) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if !reducedMotion {
      let fade = CATransition()
      fade.type = .fade
      fade.duration = 0.12
      label.add(fade, forKey: kCATransition)
    }
    label.string = statusText("Opening Bark…")
    CATransaction.commit()
  }

  init?(_ handed: Handed, dir: String, reducedMotion: Bool) {
    let file = URL(fileURLWithPath: dir).appendingPathComponent("frame.tiff")
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else { return nil }
    super.init(frame: NSRect(origin: .zero, size: handed.frame.size))
    let scale = max(1, CGFloat(image.width) / max(1, bounds.width))
    let background = CALayer()
    background.contents = image
    background.contentsScale = scale
    let status = updateStatus(reducedMotion: reducedMotion, scale: scale, label: label)
    status.position = CGPoint(x: bounds.midX.rounded(), y: bounds.midY.rounded())
    background.addSublayer(status)
    layer = background
    wantsLayer = true
  }

  required init?(coder: NSCoder) { nil }
}

private final class CoveringState {
  let dir: String
  let window: NSWindow
  var ready = false
  var pendingReveal = false
  var fullScreenObserver: NSObjectProtocol?

  init(dir: String, window: NSWindow) {
    self.dir = dir
    self.window = window
  }
}

public enum Handoff {
  /// The new window, until it can take over from the stand-in.
  private static var covering: CoveringState?
  /// The file the stand-in writes once it is on screen, and goes once it is gone: the new Bark, the old one
  /// as it asks a question, or the installer should the install not go ahead, ends it so, by no process of
  /// its own, whose executable the swap has deleted.
  private static let heldFile = "held"

  /// Whether a handoff's cover is on the new window, which then stays where the old one was.
  public static var isCovering: Bool { covering != nil }

  /// Whether `image` has any non-transparent pixels. On macOS 15+, `CGWindowListCreateImage` can return a
  /// full-sized all-transparent image when Screen Recording permission is absent or the window is alpha 0;
  /// rejecting it ensures `capture` falls back to in-process compositing rather than showing an invisible cover.
  static func hasVisiblePixels(_ image: CGImage) -> Bool {
    let side = 16
    var pixels = [UInt8](repeating: 0, count: side * side * 4)
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
      let ctx = CGContext(
        data: &pixels, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return false }
    ctx.interpolationQuality = .low
    ctx.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
    for i in stride(from: 3, to: pixels.count, by: 4) where pixels[i] > 0 {
      return true
    }
    return false
  }

  /// A child window puts feedback above even a Chromium page without baking it into the snapshot.
  /// The stand-in draws the same indicator, so this one can leave as soon as the stand-in takes over.
  private static func showProgress(on parent: NSWindow, dir: String) {
    let status = updateStatus(
      reducedMotion: NSWorkspace.shared.accessibilityDisplayShouldReduceMotion,
      scale: max(1, parent.backingScaleFactor), entering: true)
    let size = parent.frame.size
    let view = NSView(frame: NSRect(origin: .zero, size: size))
    let container = CALayer()
    status.position = CGPoint(x: (size.width / 2).rounded(), y: (size.height / 2).rounded())
    container.addSublayer(status)
    view.layer = container
    view.wantsLayer = true
    let progress = NSWindow(contentRect: parent.frame, styleMask: [.borderless], backing: .buffered, defer: false)
    progress.isRestorable = false
    progress.contentView = view
    progress.isOpaque = false
    progress.backgroundColor = .clear
    progress.hasShadow = false
    progress.animationBehavior = .none
    progress.ignoresMouseEvents = true
    progress.collectionBehavior = [.fullScreenAuxiliary]
    if headless { progress.alphaValue = 0 }
    parent.addChildWindow(progress, ordered: .above)
    progress.displayIfNeeded()
    CATransaction.flush()

    let held = URL(fileURLWithPath: dir).appendingPathComponent(heldFile).path
    let deadline = CACurrentMediaTime() + 4
    let dismiss = Timer(timeInterval: 0.025, repeats: true) { timer in
      let files = FileManager.default
      guard files.fileExists(atPath: held) || !files.fileExists(atPath: dir)
        || !parent.isVisible || CACurrentMediaTime() >= deadline else { return }
      timer.invalidate()
      parent.removeChildWindow(progress)
      progress.orderOut(nil)
    }
    RunLoop.main.add(dismiss, forMode: .common)
  }

  /// Keeps the image and placement of `window` in `dir`. Calls `done`
  /// with `false` when there is nothing to keep (the window is not on screen or minimized), and Restart to
  /// Update restarts as it did before.
  ///
  /// Uses `CGWindowListCreateImage` when available and non-empty (e.g. when Screen Recording is granted),
  /// and otherwise composites Rune's own UI frame, each visible page's engine snapshot, and the traffic lights
  /// in-process without needing Screen Recording permission.
  public static func capture(
    _ window: NSWindow,
    content: NSView,
    pageHost: any PageHost,
    captureUi: (@escaping (CGImage?) -> Void) -> Void,
    into dir: String,
    done: @escaping (Bool) -> Void
  ) {
    guard window.isVisible, !window.isMiniaturized,
      window.frame.width > 1, window.frame.height > 1
    else { return done(false) }
    showProgress(on: window, dir: dir)
    let started = Date().timeIntervalSince1970
    if window.windowNumber > 0, let number = CGWindowID(exactly: window.windowNumber),
      let image = windowImage(number), image.width > 1, image.height > 1, hasVisiblePixels(image)
    {
      return write(image, for: window, started: started, into: dir, done: done)
    }
    struct PageLayer {
      let rect: CGRect
      let cornerRadius: CGFloat
      let maskPath: CGPath?
      let view: NSView
      var image: CGImage?
    }
    var layers: [PageLayer] = content.subviews.compactMap { view in
      guard !view.isHidden, !view.bounds.isEmpty, pageHost.isPage(view) else { return nil }
      let rect = view.convert(view.bounds, to: nil)
      guard !rect.isEmpty else { return nil }
      let mask = (view.layer?.mask as? CAShapeLayer)?.path
      return PageLayer(
        rect: rect, cornerRadius: squircleRadius(view.layer), maskPath: mask, view: view, image: nil)
    }
    var uiImage: CGImage?
    var pending = 1 + layers.count
    var finished = false
    let finish = {
      guard !finished else { return }
      finished = true
      guard
        let image = composeFrame(
          window: window,
          ui: uiImage,
          pages: layers.map { ($0.rect, $0.cornerRadius, $0.maskPath, $0.image) })
      else { return done(false) }
      write(image, for: window, started: started, into: dir, done: done)
    }
    let step = {
      pending -= 1
      if pending <= 0 { finish() }
    }
    captureUi { image in
      uiImage = image
      step()
    }
    for index in layers.indices {
      let accepted = pageHost.captureView(layers[index].view) { image in
        layers[index].image = image
        step()
      }
      if !accepted { step() }
    }
    // Never hold Restart to Update for a stalled renderer: use whatever layers landed in time.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { finish() }
  }

  /// Composites Rune's UI pixels, visible page snapshots, and native traffic lights into one window-sized
  /// `CGImage` without Screen Recording permission.
  static func composeFrame(
    window: NSWindow,
    ui: CGImage?,
    pages: [(rect: CGRect, cornerRadius: CGFloat, maskPath: CGPath?, image: CGImage?)]
  ) -> CGImage? {
    let size = window.frame.size
    let scale = window.backingScaleFactor > 0 ? window.backingScaleFactor : (NSScreen.main?.backingScaleFactor ?? 2)
    let dark = window.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
    let fullScreen = window.styleMask.contains(.fullScreen)
    var buttons = [(rect: CGRect, image: CGImage)]()
    for type: NSWindow.ButtonType in [.closeButton, .miniaturizeButton, .zoomButton] {
      guard let button = window.standardWindowButton(type), !button.isHiddenOrHasHiddenAncestor,
        !button.bounds.isEmpty,
        let rep = button.bitmapImageRepForCachingDisplay(in: button.bounds)
      else { continue }
      button.cacheDisplay(in: button.bounds, to: rep)
      if let img = rep.cgImage {
        buttons.append((button.convert(button.bounds, to: nil), img))
      }
    }
    return composeImage(
      size: size, scale: scale, dark: dark, ui: ui, pages: pages, buttons: buttons, fullScreen: fullScreen)
  }

  /// Pure CoreGraphics compositor for a window frame: safe to run and unit-test on any thread.
  static func composeImage(
    size: CGSize,
    scale: CGFloat,
    dark: Bool,
    ui: CGImage?,
    pages: [(rect: CGRect, cornerRadius: CGFloat, maskPath: CGPath?, image: CGImage?)],
    buttons: [(rect: CGRect, image: CGImage)] = [],
    fullScreen: Bool = false
  ) -> CGImage? {
    let pw = Int((size.width * scale).rounded())
    let ph = Int((size.height * scale).rounded())
    guard pw > 1, ph > 1, let space = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(
        data: nil, width: pw, height: ph, bitsPerComponent: 8, bytesPerRow: pw * 4, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    else { return nil }
    context.scaleBy(x: scale, y: scale)
    let full = CGRect(origin: .zero, size: size)
    let windowRadius: CGFloat =
      fullScreen
      ? 0
      : (ProcessInfo.processInfo.isOperatingSystemAtLeast(.init(majorVersion: 26, minorVersion: 0, patchVersion: 0))
        ? 16 : 10)
    if windowRadius > 0 {
      context.addPath(CGPath(roundedRect: full, cornerWidth: windowRadius, cornerHeight: windowRadius, transform: nil))
      context.clip()
    }
    // Solid backing beneath translucent sidebars so the borderless stand-in never shows black fringes.
    context.setFillColor(
      dark
        ? CGColor(srgbRed: 0.12, green: 0.12, blue: 0.13, alpha: 1)
        : CGColor(srgbRed: 0.96, green: 0.96, blue: 0.97, alpha: 1))
    context.fill(full)
    // If Rune misses the capture deadline, keep the page and progress on this backing.
    // Dropping the whole frame would also drop the indicator throughout the relaunch.
    if let ui { context.draw(ui, in: full) }
    for page in pages {
      guard let image = page.image else { continue }
      context.saveGState()
      if page.cornerRadius > 0 {
        context.addPath(squirclePath(page.rect, radius: page.cornerRadius))
        context.clip()
      }
      if let mask = page.maskPath {
        // Page views are flipped (top-left origin), while window/CGContext coordinates are bottom-left.
        var transform = CGAffineTransform(a: 1, b: 0, c: 0, d: -1, tx: page.rect.minX, ty: page.rect.maxY)
        if let mapped = mask.copy(using: &transform) {
          context.addPath(mapped)
          context.clip(using: .evenOdd)
        }
      }
      context.draw(image, in: page.rect)
      context.restoreGState()
    }
    for button in buttons {
      context.draw(button.image, in: button.rect)
    }
    return context.makeImage()
  }

  /// Encode the Retina snapshot off the AppKit thread. Read all window state before dispatching.
  private static func write(
    _ image: CGImage, for window: NSWindow, started: TimeInterval, into dir: String, done: @escaping (Bool) -> Void
  ) {
    let frame = window.frame
    let saved: [String: Any] = [
      "frame": [frame.minX, frame.minY, frame.width, frame.height],
      "fullScreen": window.styleMask.contains(.fullScreen),
      "at": started,
    ]
    guard let json = try? JSONSerialization.data(withJSONObject: saved) else { return done(false) }
    DispatchQueue.global(qos: .userInitiated).async {
      let written = saveFrame(image, json: json, into: dir)
      DispatchQueue.main.async { done(written) }
    }
  }

  // This image lives for a single restart. Avoid PNG compression on the click path.
  fileprivate static func saveFrame(_ image: CGImage, json: Data, into dir: String) -> Bool {
    let folder = URL(fileURLWithPath: dir)
    guard let file = CGImageDestinationCreateWithURL(
      folder.appendingPathComponent("frame.tiff") as CFURL, "public.tiff" as CFString, 1, nil)
    else { return false }
    CGImageDestinationAddImage(file, image, nil)
    guard CGImageDestinationFinalize(file) else { return false }
    return (try? json.write(to: folder.appendingPathComponent("handoff.json"), options: .atomic)) != nil
  }

  private static var handoffConsumed = false

  /// The stand-in is already above the window. No second snapshot or shader is needed on launch.
  public static func coverAtLaunch(_ window: NSWindow) {
    guard !handoffConsumed else { return }
    handoffConsumed = true
    guard let dir = ProcessInfo.processInfo.environment["BARK_HANDOFF"], !dir.isEmpty else { return }
    guard let handed = Handed(dir) else {
      try? FileManager.default.removeItem(atPath: dir)
      return
    }
    window.animationBehavior = .none
    window.setFrame(handed.frame, display: false)
    window.alphaValue = 0
    let state = CoveringState(dir: dir, window: window)
    covering = state
    let ready = {
      guard covering === state, !state.ready else { return }
      state.ready = true
      if state.pendingReveal { reveal() }
    }
    let attach = Timer(timeInterval: 1.0 / 120, repeats: true) { timer in
      guard covering === state else { return timer.invalidate() }
      guard window.isVisible else { return }
      timer.invalidate()
      if handed.fullScreen && !headless {
        window.collectionBehavior.insert(.fullScreenPrimary)
        state.fullScreenObserver = NotificationCenter.default.addObserver(
          forName: NSWindow.didEnterFullScreenNotification, object: window, queue: .main
        ) { _ in ready() }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.toggleFullScreen(nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { ready() }
      } else {
        ready()
      }
    }
    RunLoop.main.add(attach, forMode: .common)
    // Never leave an invisible window behind if the shell misses the reveal or visibility event.
    DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
      guard covering === state else { return }
      state.ready = true
      reveal()
    }
  }

  public static func reveal() {
    guard let state = covering else { return }
    guard state.ready else {
      state.pendingReveal = true
      return
    }
    covering = nil
    if let observer = state.fullScreenObserver {
      NotificationCenter.default.removeObserver(observer)
    }
    if !headless {
      state.window.alphaValue = 1
      state.window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
      state.window.displayIfNeeded()
      CATransaction.flush()
    }
    state.window.animationBehavior = .default
    // Also releases older stand-ins that watch only the held file.
    try? FileManager.default.removeItem(atPath: state.dir)
  }

  /// Check executable paths, including a reopened Bark and Chromium helpers, without reading
  /// thousands of unrelated command lines. The stand-in itself stays until the new window draws.
  private static func bundleInUse(_ app: String) -> Bool {
    let count = proc_listallpids(nil, 0)
    guard count > 0 else { return true }
    var pids = [pid_t](repeating: 0, count: Int(count) + 256)
    let size = Int32(pids.count * MemoryLayout<pid_t>.stride)
    let found = proc_listallpids(&pids, size)
    guard found > 0, found < pids.count else { return true }
    let prefix = Array((app + "/Contents/").utf8)
    var path = [CChar](repeating: 0, count: 4096)
    for pid in pids.prefix(Int(found)) where pid != getpid() {
      if proc_pidpath(pid, &path, 4096) > 0 && path.withUnsafeBytes({ $0.starts(with: prefix) }) {
        return true
      }
    }
    return false
  }

  /// Only the shell's willQuit writes the second line of our private pipe. Until then a prompt
  /// can cancel this restart. Never start the new shell while the old profile is still locked.
  private static func installOnQuit(_ dir: String, parent: pid_t) {
    // Match the kernel's path, including the /private prefix macOS hides for /tmp.
    guard let path = realpath(Bundle.main.bundlePath, nil) else { return }
    let app = String(cString: path)
    free(path)
    DispatchQueue.global(qos: .userInitiated).async {
      guard let line = readLine(),
        let next = try? JSONDecoder().decode(String.self, from: Data(line.utf8))
      else { return }
      guard next.hasSuffix("/Bark.app"), !next.utf8.contains(0), app.hasSuffix(".app"),
        next.hasPrefix(URL(fileURLWithPath: dir).deletingLastPathComponent().path + "/Updates/Bark-")
      else { return }
      let files = FileManager.default
      let held = dir + "/held"
      while kill(parent, 0) == 0 {
        guard files.fileExists(atPath: held) else { return }
        Thread.sleep(forTimeInterval: 0.005)
      }
      let deadline = CACurrentMediaTime() + 2
      while bundleInUse(app) {
        guard CACurrentMediaTime() < deadline else {
          try? files.removeItem(atPath: dir)
          return
        }
        Thread.sleep(forTimeInterval: 0.025)
      }
      guard files.fileExists(atPath: held) else { return }
      swapAndOpen(app: app, next: next, dir: dir)
    }
  }

  /// As in the regular installer, let Launch Services start the app through Launcher.swift.
  /// The stand-in is still running as an accessory with Bark's bundle ID. Starting bark-shell
  /// directly here would keep the new window in the old helper's launch context.
  static func swapAndOpen(
    app: String, next: String, dir: String, opener: URL = URL(fileURLWithPath: "/usr/bin/open")
  ) {
    let files = FileManager.default
    func openApp() -> Bool {
      let process = Process()
      process.executableURL = opener
      process.arguments = ["-n", app]
      process.standardInput = FileHandle.nullDevice
      do {
        try process.run()
        // Only wait for the launch request, on the installer queue. The window keeps spinning.
        process.waitUntilExit()
        return process.terminationStatus == 0
      } catch {
        return false
      }
    }
    let swapped = renamex_np(app, next, UInt32(RENAME_SWAP)) == 0
    files.createFile(atPath: dir + "/opening", contents: nil)
    if files.isExecutableFile(atPath: app + "/Contents/Resources/app/bark-shell") && openApp() {
      if swapped { try? files.removeItem(atPath: next) }
      return
    }
    if swapped && renamex_np(app, next, UInt32(RENAME_SWAP)) == 0 { _ = openApp() }
    try? files.removeItem(atPath: dir)
  }

  /// The stand-in: shows the frame in `dir` where the old window was until its `held` file goes, or,
  /// should no new Bark come, for half a minute. It never activates and has no Dock icon.
  static func hold(_ dir: String) -> Int32 {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    // Warm up the borderless window while Rune captures. It remains unordered until the frame is ready.
    let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1, height: 1),
      styleMask: [.borderless], backing: .buffered, defer: false)
    window.isRestorable = false
    // EOF cancels a failed capture or a quit prompt.
    if CommandLine.arguments.last == "--wait" {
      let parent = getppid()
      guard let action = readLine(), action == "show" || action == "restart" else { return 1 }
      if action == "restart" { installOnQuit(dir, parent: parent) }
    }
    guard let handed = Handed(dir) else { return 1 }
    let reducedMotion = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    guard let cover = UpdateCover(handed, dir: dir, reducedMotion: reducedMotion) else { return 1 }
    window.setFrame(handed.frame, display: false)
    window.isOpaque = false
    window.backgroundColor = .clear
    window.hasShadow = !handed.fullScreen
    window.animationBehavior = .none
    window.contentView = cover
    // Stay above regular app windows when the old Bark quits and macOS activates the app behind it,
    // so that other app cannot jump over Bark's frame during the update swap.
    window.level =
      handed.fullScreen
      ? NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 1)
      : NSWindow.Level(rawValue: NSWindow.Level.normal.rawValue + 1)
    window.hidesOnDeactivate = false
    if handed.fullScreen {
      window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    }
    window.orderFrontRegardless()
    window.displayIfNeeded()
    if !handed.fullScreen { window.invalidateShadow() }
    let held = URL(fileURLWithPath: dir).appendingPathComponent(heldFile)
    var watchSource: DispatchSourceFileSystemObject?
    var leaving = false
    let leave = {
      guard !leaving else { return }
      leaving = true
      watchSource?.cancel()
      watchSource = nil
      // Input belongs to the live window from the very first frame of the fade.
      window.ignoresMouseEvents = true
      if reducedMotion { exit(0) }
      NSAnimationContext.runAnimationGroup({ context in
        context.duration = 0.16
        context.timingFunction = CAMediaTimingFunction(name: .easeOut)
        window.animator().alphaValue = 0
      }, completionHandler: { exit(0) })
    }
    // On screen: the old Bark quits once it reads this.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) {
      try? "\(getpid())".write(to: held, atomically: true, encoding: .utf8)
      // Start the fade as soon as the new Bark removes the file.
      let fd = open(held.path, O_EVTONLY)
      if fd >= 0 {
        let source = DispatchSource.makeFileSystemObjectSource(
          fileDescriptor: fd, eventMask: [.delete, .rename], queue: .main)
        source.setEventHandler { leave() }
        source.setCancelHandler { close(fd) }
        source.resume()
        watchSource = source
      }
      if !FileManager.default.fileExists(atPath: held.path) {
        leave()
        return
      }
      let opening = held.deletingLastPathComponent().appendingPathComponent("opening")
      var launching = false
      let gone = Timer(timeInterval: 0.05, repeats: true) { _ in
        if !FileManager.default.fileExists(atPath: held.path) { return leave() }
        if !launching && FileManager.default.fileExists(atPath: opening.path) {
          launching = true
          cover.opening(reducedMotion: reducedMotion)
        }
      }
      RunLoop.main.add(gone, forMode: .common)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
      try? FileManager.default.removeItem(atPath: dir)
      leave()
    }
    // A headless replay needs timers and file events only. Starting the AppKit event loop here
    // can activate the otherwise invisible helper on macOS.
    if headless { RunLoop.main.run() } else { app.run() }
    return 0
  }
}

/// Rune has submitted its first frame containing the shell. Page loads continue independently.
@_cdecl("bark_handoff_drawn")
public func handoffDrawn() {
  Handoff.reveal()
}

/// `bark-rune --hold <dir>`: the stand-in (`Handoff.hold`), called from `main` (`main.rs`).
@_cdecl("bark_hold")
public func holdFrame(_ dir: UnsafePointer<CChar>) -> Int32 {
  Handoff.hold(String(cString: dir))
}

/// For `cargo test`: composites a synthetic UI image + rounded page snapshot into `frame.tiff` +
/// `handoff.json` without `CGWindowListCreateImage` or Screen Recording permission, loads it via `Handed`,
/// and checks the status layers with and without motion. 0 on success.
@_cdecl("bark_handoff_check")
public func handoffCheck() -> Int32 {
  guard let space = CGColorSpace(name: CGColorSpace.sRGB) else { return 1 }
  func solid(_ w: Int, _ h: Int, _ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGImage? {
    guard
      let ctx = CGContext(
        data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
    else { return nil }
    ctx.setFillColor(CGColor(srgbRed: r, green: g, blue: b, alpha: a))
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    return ctx.makeImage()
  }
  let scale = 2
  guard let ui = solid(320 * scale, 200 * scale, 0.15, 0.2, 0.3),
    let page = solid(200 * scale, 180 * scale, 0.9, 0.85, 0.8),
    let blank = solid(320 * scale, 200 * scale, 0, 0, 0, 0)
  else { return 2 }
  if Handoff.hasVisiblePixels(blank) { return 11 }
  if !Handoff.hasVisiblePixels(ui) { return 12 }
  let pageRect = CGRect(x: 110, y: 10, width: 200, height: 180)
  guard
    let composed = Handoff.composeImage(
      size: CGSize(width: 320, height: 200), scale: CGFloat(scale), dark: true, ui: ui,
      pages: [(rect: pageRect, cornerRadius: 8, maskPath: nil, image: page)])
  else { return 3 }
  if composed.width != 320 * scale || composed.height != 200 * scale { return 4 }
  if !Handoff.hasVisiblePixels(composed) { return 13 }
  guard let fallback = Handoff.composeImage(
    size: CGSize(width: 320, height: 200), scale: 2, dark: true, ui: nil, pages: []),
    Handoff.hasVisiblePixels(fallback)
  else { return 17 }
  let dir = FileManager.default.temporaryDirectory.appendingPathComponent("bark-handoff-\(UUID().uuidString)")
  defer { try? FileManager.default.removeItem(at: dir) }
  do { try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) } catch {
    return 5
  }
  let saved: [String: Any] = [
    "frame": [100.0, 100.0, 320.0, 200.0],
    "fullScreen": true,
    "at": Date().timeIntervalSince1970,
  ]
  guard let json = try? JSONSerialization.data(withJSONObject: saved),
    Handoff.saveFrame(composed, json: json, into: dir.path)
  else { return 8 }
  guard let handed = Handed(dir.path), handed.fullScreen else { return 9 }
  guard let cover = UpdateCover(handed, dir: dir.path, reducedMotion: false),
    cover.layer?.contents != nil, let status = cover.layer?.sublayers?.first,
    status.position == CGPoint(x: 160, y: 100),
    status.animation(forKey: "appear") == nil,
    let rotation = status.sublayers?.last?.animation(forKey: "spin")
  else { return 10 }
  let initial = updateStatus(reducedMotion: false, scale: 2, entering: true)
  guard initial.animation(forKey: "appear") != nil, initial.bounds == status.bounds,
    rotation.beginTime > 0, initial.sublayers?.last?.animation(forKey: "spin")?.beginTime == rotation.beginTime
  else { return 15 }
  // Keep the transaction open across the assertion: on a worker thread with no run loop, committing
  // `opening`'s standalone transaction flushes immediately and drops the transition from a detached layer.
  CATransaction.begin()
  cover.opening(reducedMotion: false)
  let openingOk: Bool = {
    guard let label = status.sublayers?.first as? CATextLayer,
      (label.string as? NSAttributedString)?.string == "Opening Bark…",
      label.animation(forKey: kCATransition) != nil,
      status.sublayers?.last?.animation(forKey: "spin")?.beginTime == rotation.beginTime
    else { return false }
    return true
  }()
  CATransaction.commit()
  guard openingOk else { return 16 }
  let still = updateStatus(reducedMotion: true, scale: 2, entering: true)
  guard still.animationKeys() == nil, still.sublayers?.count == 1,
    still.sublayers?.first is CATextLayer else { return 14 }
  return 0
}
