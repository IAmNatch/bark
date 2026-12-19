import AppKit
import ImageIO
import Metal
import MetalKit
import QuartzCore

// Restart to Update without a gap on screen. The Bark being replaced keeps its window's last frame and
// where it was (`capture`), and a stand-in shows that frame (`bark_hold`, its own process of the old app's
// `Bark`) while the update installs and the new Bark starts, as the old one quits. The new Bark opens
// its window where the old one was, under a cover that draws the same frame (`coverAtLaunch`), so the
// stand-in can go without anything changing on screen. Once the selected tab has drawn, the shell asks for
// the reveal: the frame ripples away from where the person pressed Restart to Update, on a Metal shader,
// and the new window is all that is left. Everything is in the folder the shell names (`BARK_HANDOFF`):
// `frame.png`, `handoff.json`, and `held`, the stand-in's process, once its window is up.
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

/// What the old Bark left for the new one: its window's frame on screen (AppKit's, from the main display's
/// bottom left), where the ripple starts (from the window's top left, as a fraction of its size), whether it
/// was in native full screen, and when.
struct Handed {
  let frame: NSRect
  let origin: SIMD2<Float>
  let fullScreen: Bool
  let image: CGImage

  /// Left more than this long ago, the handoff is an old update's, and is not shown.
  static let freshFor: TimeInterval = 120

  init?(_ dir: String) {
    let folder = URL(fileURLWithPath: dir)
    guard
      let data = try? Data(contentsOf: folder.appendingPathComponent("handoff.json")),
      let saved = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let frame = saved["frame"] as? [Double], frame.count == 4,
      let origin = saved["origin"] as? [Double], origin.count == 2,
      let at = saved["at"] as? Double,
      Date().timeIntervalSince1970 - at < Handed.freshFor,
      let source = CGImageSourceCreateWithURL(
        folder.appendingPathComponent("frame.png") as CFURL, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
    else { return nil }
    self.frame = NSRect(x: frame[0], y: frame[1], width: frame[2], height: frame[3])
    self.origin = SIMD2(Float(origin[0]), Float(origin[1]))
    self.fullScreen = saved["fullScreen"] as? Bool ?? false
    self.image = image
  }
}

/// The ripple: the frame stays where the front has not reached, bends a little at the front, and is gone
/// behind it, where whatever is under the cover shows. The front is a circle from `origin` roughened by
/// noise, lit in the theme's accent. Under Reduce Motion it is a fade (`mode` 2).
private let shader = """
  #include <metal_stdlib>
  using namespace metal;

  struct Out { float4 position [[position]]; float2 uv; };

  vertex Out cover_vertex(uint id [[vertex_id]]) {
    float2 p = float2((id << 1) & 2, id & 2);
    Out out;
    out.position = float4(p * 2.0 - 1.0, 0.0, 1.0);
    out.uv = float2(p.x, 1.0 - p.y);
    return out;
  }

  struct Ripple { float t; float aspect; float reach; float mode; float2 origin; float2 unused; float4 accent; };

  static float hash(float2 p) {
    p = fract(p * float2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  static float noise(float2 p) {
    float2 i = floor(p), f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + float2(1, 0)), u.x), mix(hash(i + float2(0, 1)), hash(i + float2(1, 1)), u.x), u.y);
  }
  static float fbm(float2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
    return v;
  }

  fragment float4 cover_fragment(Out in [[stage_in]], texture2d<float> frame [[texture(0)]], constant Ripple& r [[buffer(0)]]) {
    constexpr sampler s(filter::linear, address::clamp_to_edge);
    float2 uv = in.uv;
    float4 here = frame.sample(s, uv);
    if (r.mode > 1.5) return here * (1.0 - r.t);
    float2 q = float2(uv.x * r.aspect, uv.y);
    float n = fbm(q * 4.0 + float2(0.0, r.t * 0.8));
    float d = distance(q, float2(r.origin.x * r.aspect, r.origin.y)) / r.reach;
    float field = d * 0.86 + (n - 0.5) * 0.16 + 0.05;
    float front = r.t * 1.22 - 0.1;
    float w = 0.055;
    float keep = smoothstep(front - w * 0.35, front + w * 0.35, field);
    float band = 1.0 - smoothstep(0.0, w, abs(field - front));
    float2 away = normalize(uv - r.origin + 1e-5);
    float4 kept = frame.sample(s, uv + away * band * 0.014) * keep;
    float3 glow = (r.accent.rgb * pow(band, 2.0) * 0.6 + pow(band, 8.0) * 0.25) * here.a;
    float a = max(kept.a, saturate(max(glow.r, max(glow.g, glow.b))));
    return float4(min(kept.rgb + glow, float3(a)), a);
  }
  """

/// A view that draws a kept frame with Metal, `progress` of the way through the ripple. It takes no clicks.
final class FrameCover: NSView {
  private let metal = CAMetalLayer()
  private let queue: MTLCommandQueue
  private let pipeline: MTLRenderPipelineState
  private let texture: MTLTexture
  private let origin: SIMD2<Float>
  private var timer: Timer?
  var progress: Float = 0
  var accent = SIMD3<Float>(0.88, 0.54, 0.42)
  var fades = false

  init?(_ handed: Handed) {
    guard
      let device = MTLCreateSystemDefaultDevice(),
      let queue = device.makeCommandQueue(),
      let library = try? device.makeLibrary(source: shader, options: nil),
      let texture = try? MTKTextureLoader(device: device).newTexture(
        cgImage: handed.image,
        options: [.SRGB: false, .textureStorageMode: MTLStorageMode.private.rawValue])
    else { return nil }
    let described = MTLRenderPipelineDescriptor()
    described.vertexFunction = library.makeFunction(name: "cover_vertex")
    described.fragmentFunction = library.makeFunction(name: "cover_fragment")
    described.colorAttachments[0].pixelFormat = .bgra8Unorm
    guard let pipeline = try? device.makeRenderPipelineState(descriptor: described) else { return nil }
    self.queue = queue
    self.pipeline = pipeline
    self.texture = texture
    self.origin = handed.origin
    super.init(frame: NSRect(origin: .zero, size: handed.frame.size))
    metal.device = device
    metal.pixelFormat = .bgra8Unorm
    metal.isOpaque = false
    // The frame's pixels are the display's, as the window server composited them.
    metal.colorspace = handed.image.colorSpace
    layer = metal
    wantsLayer = true
    autoresizingMask = [.width, .height]
  }

  required init?(coder: NSCoder) { nil }

  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    draw()
  }

  override func layout() {
    super.layout()
    draw()
  }

  /// Draws the frame as it is at `progress`.
  func draw() {
    let scale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2
    metal.contentsScale = scale
    let size = CGSize(width: bounds.width * scale, height: bounds.height * scale)
    guard size.width > 0, size.height > 0 else { return }
    if metal.drawableSize != size { metal.drawableSize = size }
    guard let drawable = metal.nextDrawable(), let commands = queue.makeCommandBuffer() else {
      return
    }
    let pass = MTLRenderPassDescriptor()
    pass.colorAttachments[0].texture = drawable.texture
    pass.colorAttachments[0].loadAction = .clear
    pass.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
    pass.colorAttachments[0].storeAction = .store
    guard let encoder = commands.makeRenderCommandEncoder(descriptor: pass) else { return }
    let aspect = Float(bounds.width / max(bounds.height, 1))
    // The ripple has reached the whole window once it has reached its farthest corner.
    let corners: [SIMD2<Float>] = [SIMD2(0, 0), SIMD2(1, 0), SIMD2(0, 1), SIMD2(1, 1)]
    let reach = corners.map { (corner: SIMD2<Float>) -> Float in
      let apart = (corner - origin) * SIMD2<Float>(aspect, 1)
      return (apart * apart).sum().squareRoot()
    }.max() ?? 1
    var ripple: [Float] = [
      progress, aspect, reach, fades ? 2 : 0, origin.x, origin.y, 0, 0, accent.x, accent.y, accent.z, 1,
    ]
    encoder.setRenderPipelineState(pipeline)
    encoder.setFragmentTexture(texture, index: 0)
    encoder.setFragmentBytes(&ripple, length: ripple.count * MemoryLayout<Float>.size, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()
    commands.present(drawable)
    commands.commit()
  }

  /// Runs `progress` from 0 to 1 over `seconds`, eased in and out, then calls `done`.
  func run(_ seconds: Double, _ done: @escaping () -> Void) {
    let start = CACurrentMediaTime()
    timer?.invalidate()
    let tick = Timer(timeInterval: 1.0 / 120, repeats: true) { [weak self] timer in
      guard let self else { return timer.invalidate() }
      let t = Float(min(1, (CACurrentMediaTime() - start) / seconds))
      self.progress = t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2
      self.draw()
      if t >= 1 {
        timer.invalidate()
        done()
      }
    }
    timer = tick
    RunLoop.main.add(tick, forMode: .common)
  }
}

/// A lightweight layer-hosting view for the stand-in process: displays the captured frame immediately
/// without compiling Metal shaders, so the stand-in appears on screen before the old Bark hides.
private final class StaticCover: NSView {
  private let imageLayer = CALayer()

  init(_ handed: Handed) {
    super.init(frame: NSRect(origin: .zero, size: handed.frame.size))
    imageLayer.contents = handed.image
    imageLayer.contentsGravity = .resize
    imageLayer.contentsScale = NSScreen.main?.backingScaleFactor ?? 2
    layer = imageLayer
    wantsLayer = true
    autoresizingMask = [.width, .height]
  }

  required init?(coder: NSCoder) { nil }

  override func viewDidMoveToWindow() {
    super.viewDidMoveToWindow()
    if let scale = window?.backingScaleFactor, scale > 0 {
      imageLayer.contentsScale = scale
    }
  }
}

/// A clear, borderless window that shows `cover`. The new window's cover lets clicks through to it; the
/// stand-in, with no window of Bark's under it, takes them, so none lands on what is behind.
private func coverWindow(
  _ frame: NSRect, _ cover: NSView, standIn: Bool, fullScreen: Bool = false
) -> NSWindow {
  let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
  window.isOpaque = false
  window.backgroundColor = .clear
  window.hasShadow = standIn && !fullScreen
  window.animationBehavior = .none
  window.ignoresMouseEvents = !standIn
  window.isReleasedWhenClosed = false
  window.contentView = cover
  return window
}

private final class CoveringState {
  let dir: String
  let window: NSWindow
  let cover: FrameCover
  let fullScreen: Bool
  var shown: NSWindow?
  var ready = false
  var pendingReveal = false
  var pendingAccent: String?
  var fullScreenObserver: NSObjectProtocol?

  init(dir: String, window: NSWindow, cover: FrameCover, fullScreen: Bool) {
    self.dir = dir
    self.window = window
    self.cover = cover
    self.fullScreen = fullScreen
  }
}

public enum Handoff {
  /// The new window's cover, until the reveal is done.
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

  /// Keeps `window`'s frame on screen, where it is, and where the pointer is in it, in `dir`. Calls `done`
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
    if window.windowNumber > 0, let number = CGWindowID(exactly: window.windowNumber),
      let image = windowImage(number), image.width > 1, image.height > 1, hasVisiblePixels(image)
    {
      return done(write(image, for: window, into: dir))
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
      done(write(image, for: window, into: dir))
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
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { finish() }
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
    guard let ui else { return nil }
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
    context.draw(ui, in: full)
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

  private static func write(_ image: CGImage, for window: NSWindow, into dir: String) -> Bool {
    let folder = URL(fileURLWithPath: dir)
    guard
      let png = CGImageDestinationCreateWithURL(
        folder.appendingPathComponent("frame.png") as CFURL, "public.png" as CFString, 1, nil)
    else { return false }
    CGImageDestinationAddImage(png, image, nil)
    guard CGImageDestinationFinalize(png) else { return false }
    let frame = window.frame
    // The ripple starts where the person pressed Restart to Update; from the menu, at the sidebar's foot,
    // where the button is.
    var at = window.mouseLocationOutsideOfEventStream
    if !NSRect(origin: .zero, size: frame.size).contains(at) { at = NSPoint(x: 44, y: 70) }
    let saved: [String: Any] = [
      "frame": [frame.minX, frame.minY, frame.width, frame.height],
      "origin": [at.x / frame.width, 1 - at.y / frame.height],
      "fullScreen": window.styleMask.contains(.fullScreen),
      "at": Date().timeIntervalSince1970,
    ]
    guard let json = try? JSONSerialization.data(withJSONObject: saved) else { return false }
    return (try? json.write(to: folder.appendingPathComponent("handoff.json"), options: .atomic))
      != nil
  }

  private static var handoffConsumed = false

  /// Puts the cover on the new main `window` as it attaches, when the shell names a handoff
  /// (`BARK_HANDOFF`): the window goes where the old one was, and shows nothing of its own until the cover
  /// is on it, in front.
  public static func coverAtLaunch(_ window: NSWindow) {
    guard !handoffConsumed else { return }
    handoffConsumed = true
    guard let dir = ProcessInfo.processInfo.environment["BARK_HANDOFF"], !dir.isEmpty else { return }
    // Without a cover the frame is not shown here, and the stand-in goes with the folder.
    guard let handed = Handed(dir), let cover = FrameCover(handed) else {
      try? FileManager.default.removeItem(atPath: dir)
      return
    }
    window.animationBehavior = .none
    window.setFrame(handed.frame, display: false)
    window.alphaValue = 0
    let shown = coverWindow(handed.frame, cover, standIn: false, fullScreen: handed.fullScreen)
    if handed.fullScreen { shown.collectionBehavior = [.fullScreenAuxiliary] }
    // A child window is ordered in by its parent, not by the calls a headless run conceals (`Headless.swift`).
    if headless { shown.alphaValue = 0 }
    let state = CoveringState(dir: dir, window: window, cover: cover, fullScreen: handed.fullScreen)
    covering = state
    let attachCover = {
      guard covering === state, !state.ready else { return }
      if let observer = state.fullScreenObserver {
        NotificationCenter.default.removeObserver(observer)
        state.fullScreenObserver = nil
      }
      shown.setFrame(window.frame, display: false)
      window.addChildWindow(shown, ordered: .above)
      cover.draw()
      state.shown = shown
      state.ready = true
      if state.pendingReveal {
        let accent = state.pendingAccent
        covering = nil
        performReveal(state, accent: accent)
      }
    }
    // A child window is ordered in with its parent, which is still to be shown.
    let attach = Timer(timeInterval: 1.0 / 120, repeats: true) { timer in
      guard covering === state else { return timer.invalidate() }
      guard window.isVisible else { return }
      timer.invalidate()
      if handed.fullScreen && !headless {
        // Re-enter native full screen behind the stand-in so the Space transition is invisible.
        // Activate first so macOS honors `toggleFullScreen` even right after `open -n`.
        window.collectionBehavior.insert(.fullScreenPrimary)
        state.fullScreenObserver = NotificationCenter.default.addObserver(
          forName: NSWindow.didEnterFullScreenNotification, object: window, queue: .main
        ) { _ in attachCover() }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.toggleFullScreen(nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { attachCover() }
      } else {
        attachCover()
      }
    }
    RunLoop.main.add(attach, forMode: .common)
    // A reveal the shell never asks for is done anyway.
    DispatchQueue.main.asyncAfter(deadline: .now() + 15) { reveal(accent: nil) }
  }

  /// Ripples the cover away, in `accent` (`#rrggbb`), and lets the stand-in go.
  public static func reveal(accent: String?) {
    guard let state = covering else { return }
    if !state.ready {
      state.pendingReveal = true
      state.pendingAccent = accent
      return
    }
    covering = nil
    performReveal(state, accent: accent)
  }

  private static func performReveal(_ state: CoveringState, accent: String?) {
    if let observer = state.fullScreenObserver {
      NotificationCenter.default.removeObserver(observer)
      state.fullScreenObserver = nil
    }
    let heldPath = URL(fileURLWithPath: state.dir).appendingPathComponent(heldFile).path
    let standInPid: pid_t? = (try? String(contentsOfFile: heldPath, encoding: .utf8))
      .flatMap { pid_t($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
      .flatMap { $0 > 0 ? $0 : nil }
    // Bring the fully loaded new window to full opacity and frontmost behind the static cover
    // before dismissing the floating stand-in, so no flash or double shadow is ever visible.
    if let shown = state.shown {
      shown.setFrame(state.window.frame, display: false)
      state.cover.draw()
    }
    if !headless {
      state.window.alphaValue = 1
      state.window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
    }
    try? FileManager.default.removeItem(atPath: heldPath)
    let done = {
      if let shown = state.shown {
        state.window.removeChildWindow(shown)
        shown.orderOut(nil)
      }
      state.window.animationBehavior = .default
      try? FileManager.default.removeItem(atPath: state.dir)
    }
    guard state.shown != nil else { return done() }
    if let accent, let color = rgb(accent) { state.cover.accent = color }
    state.cover.fades = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
    let startRipple = {
      state.cover.run(state.cover.fades ? 0.25 : 0.72, done)
    }
    // Wait until the floating stand-in has exited (typically <10ms via kqueue) and a few frames have
    // composited `window.alphaValue = 1` behind `shown`, so the ripple's opening frames are unobstructed.
    let startedAt = CACurrentMediaTime()
    let waitStandIn = Timer(timeInterval: 0.005, repeats: true) { timer in
      let elapsed = CACurrentMediaTime() - startedAt
      let standInGone = standInPid.map { kill($0, 0) != 0 && errno == ESRCH } ?? true
      if (standInGone && elapsed >= 0.05) || elapsed >= 0.16 {
        timer.invalidate()
        startRipple()
      }
    }
    RunLoop.main.add(waitStandIn, forMode: .common)
  }

  private static func rgb(_ hex: String) -> SIMD3<Float>? {
    let digits = hex.hasPrefix("#") ? String(hex.dropFirst()) : hex
    guard digits.count == 6, let value = UInt32(digits, radix: 16) else { return nil }
    return SIMD3(
      Float((value >> 16) & 0xff) / 255, Float((value >> 8) & 0xff) / 255, Float(value & 0xff) / 255)
  }

  /// The stand-in: shows the frame in `dir` where the old window was until its `held` file goes, or,
  /// should no new Bark come, for half a minute. It never activates and has no Dock icon.
  static func hold(_ dir: String) -> Int32 {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    guard let handed = Handed(dir) else { return 1 }
    let cover = StaticCover(handed)
    let window = coverWindow(handed.frame, cover, standIn: true, fullScreen: handed.fullScreen)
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
    let leave = {
      watchSource?.cancel()
      watchSource = nil
      window.orderOut(nil)
      exit(0)
    }
    // On screen: the old Bark quits once it reads this.
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) {
      try? "\(getpid())".write(to: held, atomically: true, encoding: .utf8)
      // Watch `held` with kqueue so the stand-in vanishes in <1ms when the new Bark removes it.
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
      let gone = Timer(timeInterval: 0.05, repeats: true) { _ in
        if !FileManager.default.fileExists(atPath: held.path) { leave() }
      }
      RunLoop.main.add(gone, forMode: .common)
    }
    DispatchQueue.main.asyncAfter(deadline: .now() + 30) {
      NSAnimationContext.runAnimationGroup(
        { context in
          context.duration = 0.3
          window.animator().alphaValue = 0
        },
        completionHandler: {
          // A launch later on is no new Bark come for it.
          try? FileManager.default.removeItem(atPath: dir)
          leave()
        })
    }
    app.run()
    return 0
  }
}

/// `bark-rune --hold <dir>`: the stand-in (`Handoff.hold`), called from `main` (`main.rs`).
@_cdecl("bark_hold")
public func holdFrame(_ dir: UnsafePointer<CChar>) -> Int32 {
  Handoff.hold(String(cString: dir))
}

/// For `cargo test`: composites a synthetic UI image + rounded page snapshot into `frame.png` +
/// `handoff.json` without `CGWindowListCreateImage` or Screen Recording permission, loads it via `Handed`,
/// and verifies `FrameCover` builds its Metal pipeline and texture. 0 on success.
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
  let dir = FileManager.default.temporaryDirectory.appendingPathComponent("bark-handoff-\(UUID().uuidString)")
  defer { try? FileManager.default.removeItem(at: dir) }
  do { try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true) } catch {
    return 5
  }
  guard
    let png = CGImageDestinationCreateWithURL(
      dir.appendingPathComponent("frame.png") as CFURL, "public.png" as CFString, 1, nil)
  else { return 6 }
  CGImageDestinationAddImage(png, composed, nil)
  guard CGImageDestinationFinalize(png) else { return 7 }
  let saved: [String: Any] = [
    "frame": [100.0, 100.0, 320.0, 200.0],
    "origin": [0.15, 0.85],
    "fullScreen": true,
    "at": Date().timeIntervalSince1970,
  ]
  guard let json = try? JSONSerialization.data(withJSONObject: saved),
    (try? json.write(to: dir.appendingPathComponent("handoff.json"), options: .atomic)) != nil
  else { return 8 }
  guard let handed = Handed(dir.path), handed.fullScreen else { return 9 }
  guard FrameCover(handed) != nil else { return 10 }
  let staticCover = StaticCover(handed)
  guard (staticCover.layer?.contents as AnyObject?) === (handed.image as AnyObject) else { return 14 }
  return 0
}
