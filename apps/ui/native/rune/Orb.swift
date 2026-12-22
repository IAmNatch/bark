import AppKit
import Metal
import QuartzCore

/// The orb that shows an agent at work: a glass ball of moving light, in the theme's accent.
///
/// Drawn in Rune, every frame of it would draw the whole window. A shader draws one round of its motion
/// instead, once, as the frames of a single small image, and Core Animation plays them on a layer over the
/// sidebar. So Bark does no work for a frame, however many orbs there are and however long an agent works.
struct OrbLook: Hashable {
  /// The theme's accent, `0xRRGGBB`.
  let accent: UInt32
  let light: Bool
  /// The ball's width, in pixels.
  let pixels: Int
}

struct OrbFilm {
  static let frames = 180
  static let columns = 15
  static let rate = 30.0
  /// How much wider than the ball a frame is, for its glow.
  static let room = 1.75
  static var rows: Int { frames / columns }
  static var seconds: Double { Double(frames) / rate }

  let image: CGImage

  /// Where each frame is in the image, as a share of it, from the image's top left.
  static let places: [CGRect] = (0..<frames).map { frame in
    let (width, height) = (1 / CGFloat(columns), 1 / CGFloat(rows))
    return CGRect(x: CGFloat(frame % columns) * width, y: CGFloat(frame / columns) * height, width: width, height: height)
  }
  static func cell(_ look: OrbLook) -> Int { Int((Double(look.pixels) * room).rounded(.up)) }
}

/// Draws the films, off the main thread: compiling the shader takes tens of milliseconds.
final class OrbStudio {
  private let queue = DispatchQueue(label: "bark.orb", qos: .userInitiated)
  private var tools: (device: MTLDevice, commands: MTLCommandQueue, pipeline: MTLRenderPipelineState)?

  func film(_ look: OrbLook, _ done: @escaping (OrbFilm?) -> Void) {
    queue.async { [self] in
      let film = draw(look)
      DispatchQueue.main.async { done(film) }
    }
  }

  private struct Uniforms {
    var accent: SIMD4<Float>
    var grid: SIMD4<Float>
    var room: SIMD4<Float>
  }

  func draw(_ look: OrbLook) -> OrbFilm? {
    if tools == nil { tools = Self.open() }
    guard let (device, commands, pipeline) = tools else { return nil }
    let cell = OrbFilm.cell(look)
    let (width, height) = (cell * OrbFilm.columns, cell * OrbFilm.rows)
    let form = MTLTextureDescriptor.texture2DDescriptor(
      pixelFormat: .bgra8Unorm, width: width, height: height, mipmapped: false)
    form.usage = .renderTarget
    form.storageMode = .shared
    guard let texture = device.makeTexture(descriptor: form), let buffer = commands.makeCommandBuffer()
    else { return nil }
    let pass = MTLRenderPassDescriptor()
    pass.colorAttachments[0].texture = texture
    pass.colorAttachments[0].loadAction = .dontCare
    pass.colorAttachments[0].storeAction = .store
    guard let encoder = buffer.makeRenderCommandEncoder(descriptor: pass) else { return nil }
    func channel(_ shift: UInt32) -> Float { Float((look.accent >> shift) & 255) / 255 }
    var uniforms = Uniforms(
      accent: [channel(16), channel(8), channel(0), look.light ? 1 : 0],
      grid: [Float(OrbFilm.columns), Float(OrbFilm.rows), Float(cell), Float(OrbFilm.frames)],
      room: [Float(cell) / Float(look.pixels), Float(look.pixels), 0, 0])
    encoder.setRenderPipelineState(pipeline)
    encoder.setFragmentBytes(&uniforms, length: MemoryLayout<Uniforms>.stride, index: 0)
    encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
    encoder.endEncoding()
    buffer.commit()
    buffer.waitUntilCompleted()
    guard buffer.status == .completed else { return nil }
    let row = width * 4
    var pixels = Data(count: row * height)
    pixels.withUnsafeMutableBytes {
      texture.getBytes(
        $0.baseAddress!, bytesPerRow: row, from: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0)
    }
    guard let space = CGColorSpace(name: CGColorSpace.sRGB), let source = CGDataProvider(data: pixels as CFData),
      let image = CGImage(
        width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: row, space: space,
        bitmapInfo: CGBitmapInfo(
          rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue),
        provider: source, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
    else { return nil }
    return OrbFilm(image: image)
  }

  private static func open() -> (MTLDevice, MTLCommandQueue, MTLRenderPipelineState)? {
    guard let device = MTLCreateSystemDefaultDevice(), let commands = device.makeCommandQueue() else { return nil }
    do {
      let library = try device.makeLibrary(source: shader, options: nil)
      let form = MTLRenderPipelineDescriptor()
      form.vertexFunction = library.makeFunction(name: "orb_vertex")
      form.fragmentFunction = library.makeFunction(name: "orb_fragment")
      form.colorAttachments[0].pixelFormat = .bgra8Unorm
      return (device, commands, try device.makeRenderPipelineState(descriptor: form))
    } catch {
      FileHandle.standardError.write(Data("The agent's orb has no shader: \(error)\n".utf8))
      return nil
    }
  }

  /// Everything that moves goes round a whole number of times in the film, so its end meets its start.
  /// The landing page's demo has a copy in GLSL (`apps/web/src/demo/orb.ts`): change them together.
  private static let shader = """
    #include <metal_stdlib>
    using namespace metal;

    struct Uniforms { float4 accent; float4 grid; float4 room; };

    vertex float4 orb_vertex(uint id [[vertex_id]]) {
      return float4(id == 1 ? 3.0 : -1.0, id == 2 ? 3.0 : -1.0, 0.0, 1.0);
    }

    static float3 linear(float3 c) {
      return select(pow((c + 0.055) / 1.055, 2.4), c / 12.92, c <= 0.04045);
    }
    static float3 gamma(float3 c) {
      return select(1.055 * pow(max(c, 0.0), 1.0 / 2.4) - 0.055, c * 12.92, c <= 0.0031308);
    }
    static float3 to_oklab(float3 c) {
      float3 lms = pow(max(float3x3(float3(0.4122214708, 0.2119034982, 0.0883024619),
                                    float3(0.5363325363, 0.6806995451, 0.2817188376),
                                    float3(0.0514459929, 0.1073969566, 0.6299787005)) * c, 0.0), 1.0 / 3.0);
      return float3x3(float3(0.2104542553, 1.9779984951, 0.0259040371),
                      float3(0.7936177850, -2.4285922050, 0.7827717662),
                      float3(-0.0040720468, 0.4505937099, -0.8086757660)) * lms;
    }
    static float3 from_oklab(float3 lab) {
      float3 lms = float3x3(float3(1.0), float3(0.3963377774, -0.1055613458, -0.0894841775),
                            float3(0.2158037573, -0.0638541728, -1.2914855480)) * lab;
      lms = lms * lms * lms;
      return max(float3x3(float3(4.0767416621, -1.2684380046, -0.0041960863),
                          float3(-3.3077115913, 2.6097574011, -0.7034186147),
                          float3(0.2309699292, -0.3413193965, 1.7076147010)) * lms, 0.0);
    }

    /// The accent's hue turned by `turn` radians, at a lightness of its own.
    static float3 tone(float3 lab, float turn, float lightness, float chroma) {
      float2 way = float2(cos(turn), sin(turn));
      float2 ab = float2(lab.y * way.x - lab.z * way.y, lab.y * way.y + lab.z * way.x) * chroma;
      return from_oklab(float3(lightness, ab));
    }
    static float2 turned(float2 p, float angle) {
      return float2(p.x * cos(angle) - p.y * sin(angle), p.x * sin(angle) + p.y * cos(angle));
    }

    fragment float4 orb_fragment(float4 at [[position]], constant Uniforms &u [[buffer(0)]]) {
      float2 place = floor(at.xy / u.grid.z);
      float2 p = ((at.xy - place * u.grid.z) / u.grid.z * 2.0 - 1.0) * u.room.x;
      p.y = -p.y;
      float t = (place.y * u.grid.x + place.x) / u.grid.w * M_PI_F * 2.0;
      bool light = u.accent.w > 0.5;
      float3 lab = to_oklab(linear(u.accent.rgb));
      // A grey accent stays grey; a faint one still tells its bands apart.
      float vivid = clamp(0.14 / max(length(lab.yz), 0.02), 1.0, 1.6);

      float r = length(p);
      float edge = 2.0 / u.room.y;
      float inside = 1.0 - smoothstep(1.0 - edge, 1.0 + edge * 0.35, r);
      float z = sqrt(max(1.0 - r * r, 0.0));

      // Currents in the glass, which bends them more toward its edge. Few and wide: the ball is 16 points.
      float2 q = turned(p * (0.85 + 0.6 * (1.0 - z)), t);
      q += 0.5 * float2(sin(q.y * 1.7 + t), cos(q.x * 1.5 - t));
      q += 0.22 * float2(sin(q.y * 2.6 - t * 2.0 + 1.7), cos(q.x * 2.4 + t * 2.0));
      float a = 0.5 + 0.5 * sin(q.x * 1.9 + q.y * 1.1 + t);
      float b = 0.5 + 0.5 * sin(q.y * 2.1 - q.x * 1.2 - t + 0.9);

      float3 deep = tone(lab, -0.3, light ? 0.44 : 0.27, vivid * 0.9);
      float3 body = tone(lab, 0.0, light ? 0.62 : 0.58, vivid * 1.15);
      float3 warm = tone(lab, 0.55, light ? 0.72 : 0.74, vivid);
      float3 cool = tone(lab, -0.6, light ? 0.74 : 0.78, vivid * 0.9);
      float3 hot = tone(lab, 0.1, 0.96, 0.3);

      float3 colour = mix(deep, body, smoothstep(0.15, 0.85, a));
      colour = mix(colour, warm, smoothstep(0.55, 1.05, a * 0.55 + b * 0.55));
      colour = mix(colour, cool, smoothstep(0.62, 1.0, b * (1.25 - a)) * 0.9);
      // Where two currents meet they light the glass from inside.
      float meet = exp(-pow((a - b) * 4.5, 2.0)) * smoothstep(0.35, 0.9, a);
      colour += hot * meet * 0.42 * z;
      // The ball is round: darker below, lit from above.
      colour *= 0.62 + 0.5 * smoothstep(-1.0, 0.9, p.y + 0.35 * z);

      // A light runs round the rim, soft ahead and long behind.
      float angle = atan2(p.y, p.x);
      float behind = fract((angle + t * 2.0) / (M_PI_F * 2.0));
      float run = pow(behind, 3.5) * (1.0 - smoothstep(0.8, 1.0, behind)) * 2.1;
      float rim = smoothstep(0.55, 1.0, r);
      colour += mix(warm, hot, 0.7) * rim * (0.2 + run);
      // The window it stands by.
      float2 to = (p - float2(-0.32, 0.46)) * float2(1.0, 1.4);
      colour += exp(-dot(to, to) * 14.0) * 0.6;

      float breath = 0.5 + 0.5 * sin(t * 2.0);
      float out = max(r - 1.0, 0.0);
      float reach = 1.0 - smoothstep(0.0, u.room.x - 1.0, out);
      float glow = exp(-out * 4.5) * reach * ((light ? 0.24 : 0.40) + 0.16 * breath + 0.4 * run);
      float3 halo = mix(body, warm, min(run, 1.0));

      float3 shown = gamma(min(colour, 1.0));
      float3 around = gamma(min(halo, 1.0));
      float cover = inside + glow * (1.0 - inside);
      float grain = fract(sin(dot(at.xy, float2(12.9898, 78.233))) * 43758.5453) / 255.0 - 0.5 / 255.0;
      return float4(clamp(shown * inside + around * glow * (1.0 - inside) + grain * cover, 0.0, cover), cover);
    }
    """
}

/// One orb: its film, playing in a layer the size of a frame, inside a layer that cuts it to its list.
private final class OrbLayer {
  let clip = CALayer()
  private let ball = CALayer()
  private var film: CGImage?
  private var still: Bool?

  init() {
    clip.masksToBounds = true
    clip.addSublayer(ball)
  }

  func place(ball box: CGRect, in cut: CGRect, alpha: CGFloat) {
    if clip.frame != cut { clip.frame = cut }
    // The film has a margin on every side, for the glow.
    let margin = box.width * (OrbFilm.room - 1) / 2
    let frame = box.insetBy(dx: -margin, dy: -margin).offsetBy(dx: -cut.minX, dy: -cut.minY)
    if ball.frame != frame { ball.frame = frame }
    if ball.opacity != Float(alpha) { ball.opacity = Float(alpha) }
  }

  func play(_ next: CGImage, still: Bool) {
    guard film !== next || self.still != still else { return }
    if film !== next {
      film = next
      ball.contents = next
    }
    guard self.still != still else { return }
    self.still = still
    ball.contentsRect = OrbFilm.places[0]
    guard !still else { return ball.removeAnimation(forKey: "orb") }
    let turn = CAKeyframeAnimation(keyPath: "contentsRect")
    turn.values = OrbFilm.places.map { NSValue(rect: $0) }
    turn.calculationMode = .discrete
    turn.duration = OrbFilm.seconds
    turn.repeatCount = .infinity
    turn.isRemovedOnCompletion = false
    // Every orb is at the same place in its round, and the display need not run faster for it.
    turn.beginTime = 0.001
    let rate = Float(OrbFilm.rate)
    turn.preferredFrameRateRange = CAFrameRateRange(minimum: rate, maximum: rate, preferred: rate)
    ball.add(turn, forKey: "orb")
  }
}

/// The window's orbs, over Rune's layer and under the pages, palettes and menus.
final class OrbStage: NSView {
  private let studio = OrbStudio()
  private var orbs = [UInt64: (layer: OrbLayer, look: OrbLook)]()
  private var films = [OrbLook: OrbFilm]()
  private var drawing: OrbLook?

  override var isFlipped: Bool { true }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
  override func isAccessibilityElement() -> Bool { false }

  override init(frame: NSRect) {
    super.init(frame: frame)
    wantsLayer = true
    autoresizingMask = [.width, .height]
  }
  required init?(coder: NSCoder) { nil }

  var count: Int { orbs.count }
  var playing: Bool { !orbs.isEmpty && orbs.values.allSatisfy { films[$0.look] != nil } }

  /// Shows the orb `key` with its ball at `box`, cut to `cut`; an empty box takes it away.
  func show(_ key: UInt64, box: CGRect, cut: CGRect, alpha: CGFloat, size: CGFloat, accent: UInt32, light: Bool) {
    guard !box.isEmpty else {
      orbs.removeValue(forKey: key)?.layer.clip.removeFromSuperlayer()
      // The films go with the last orb.
      if orbs.isEmpty { films.removeAll() }
      return
    }
    let scale = window?.backingScaleFactor ?? 2
    let look = OrbLook(accent: accent, light: light, pixels: Int((size * scale).rounded()))
    let orb = orbs[key]?.layer ?? OrbLayer()
    if orbs[key] == nil { layer?.addSublayer(orb.clip) }
    orbs[key] = (orb, look)
    orb.place(ball: box, in: cut, alpha: alpha)
    if let film = films[look] { orb.play(film.image, still: reduced) } else { draw() }
  }

  private var reduced: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }

  func updateMotion() {
    for (orb, look) in orbs.values { if let film = films[look] { orb.play(film.image, still: reduced) } }
  }

  /// Draws one missing film at a time: a theme's dial asks for many, of which only the last is wanted.
  private func draw() {
    guard drawing == nil, let look = orbs.values.first(where: { films[$0.look] == nil })?.look else { return }
    drawing = look
    studio.film(look) { [weak self] film in
      guard let self else { return }
      drawing = nil
      // Without a shader there is no film to wait for.
      guard let film else { return }
      let wanted = Set(orbs.values.map(\.look))
      films = films.filter { wanted.contains($0.key) }
      if wanted.contains(look) { films[look] = film }
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      updateMotion()
      CATransaction.commit()
      draw()
    }
  }
}
