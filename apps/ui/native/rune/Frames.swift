import AppKit
import QuartzCore

extension NSWindow {
  /// An update opens a transparent window behind the stand-in. Once that window is taking keys,
  /// draw menus on the fallback timer until AppKit reports visibility and the display link can run.
  var canDrawSurface: Bool {
    occlusionState.contains(.visible) || (isKeyWindow && isVisible && alphaValue > 0 && !isMiniaturized)
  }
}

extension CAAnimation {
  func matchDisplay(_ screen: NSScreen?) {
    if #available(macOS 12.0, *), let hz = screen?.maximumFramesPerSecond, hz > 0 {
      let maximum = Float(hz)
      preferredFrameRateRange = CAFrameRateRange(
        minimum: min(60, maximum), maximum: maximum, preferred: maximum)
    }
  }
}

final class SurfaceLayer: CAMetalLayer {
  var timing: FrameTiming?
  // Rune's embedded host calls nextDrawable synchronously. Hand it the
  // display link's drawable once, for the duration of this main-thread tick.
  var scheduled: CAMetalDrawable?

  /// The size it draws at, kept while it rests.
  private var drawnSize: CGSize?
  var resting: Bool { drawnSize != nil }

  /// Gives back its drawables, up to three of the window's size (29 MB each on a 14-inch MacBook Pro),
  /// while there is nothing to show, but for the one it last showed, which stays until the next frame.
  /// Only a new drawable size frees them: pausing or ending the display link, or hiding the view, does not.
  func rest() {
    guard !resting else { return }
    drawnSize = drawableSize
    drawableSize = CGSize(width: 1, height: 1)
  }

  /// Takes back the size it drew at. Rune sets one only when the surface's own size changes.
  func wake() {
    guard let size = drawnSize else { return }
    drawnSize = nil
    drawableSize = size
  }

  // Only for the timer-backed path, while no display link owns this layer.
  // Leave the scheduled drawable and all timing state on the main thread.
  func acquireFallback(_ deliver: @escaping (CAMetalDrawable?) -> Void) {
    DispatchQueue.global(qos: .userInteractive).async {
      let drawable = super.nextDrawable()
      DispatchQueue.main.async { deliver(drawable) }
    }
  }

  override func nextDrawable() -> CAMetalDrawable? {
    let drawable: CAMetalDrawable?
    let start = timing == nil ? 0 : CACurrentMediaTime()
    if let scheduled {
      drawable = scheduled
      self.scheduled = nil
    } else {
      drawable = super.nextDrawable()
    }
    guard let timing else { return drawable }
    timing.acquisition = CACurrentMediaTime() - start
    let index = timing.count
    drawable?.addPresentedHandler { frame in
      let time = frame.presentedTime
      DispatchQueue.main.async { timing.present(time, at: index) }
    }
    return drawable
  }
}

// Smoke only. Match callbacks to submissions by index so late callbacks and
// intentional pauses between interactions don't look like animation hitches.
final class FrameTiming {
  private struct Frame {
    let target: Double
    let submitted: Double
    let duration: Double
    let wait: Double
    let continuous: Bool
    var presented = 0.0
  }
  let phase: String
  private let hz: Int
  private var frames = [Frame]()
  var count: Int { frames.count }
  var acquisition = 0.0
  var longestFallbackWait = 0.0

  init(_ phase: String, hz: Int) {
    self.phase = phase
    self.hz = hz
  }
  func present(_ time: Double, at index: Int) {
    if frames.indices.contains(index) { frames[index].presented = time }
  }
  func record(_ elapsed: Double, target: Double, continuous: Bool) {
    frames.append(
      Frame(
        target: target, submitted: CACurrentMediaTime(), duration: elapsed * 1000,
        wait: acquisition * 1000,
        continuous: continuous))
    acquisition = 0
  }
  func finish() {
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.report() }
  }
  private func report() {
    guard !frames.isEmpty else { return }
    // A discarded drawable has no timestamp. Keep measuring from the last
    // displayed frame until the animation actually comes to rest.
    var previous: Frame?
    var gaps = [Double]()
    var lastIndex = 0
    for (i, frame) in frames.enumerated() {
      if frame.presented > 0 {
        if let before = previous, frame.presented > before.presented {
          let gap = (frame.presented - before.presented) * 1000
          gaps.append(gap)
          if hz > 0 && gap > 1500 / Double(hz) {
            var detail = String(
              format: "present %.2f ms submit %.2f ms", gap,
              (frame.submitted - before.submitted) * 1000)
            if frame.target > 0 && before.target > 0 {
              let targetGap = (frame.target - before.target) * 1000
              let late = (frame.presented - frame.target) * 1000
              detail += String(
                format: " target gap %.2f ms, presented %+.2f ms from target", targetGap, late)
            }
            if i > lastIndex + 1 {
              detail += ", unpresented \(i - lastIndex - 1)"
            }
            FileHandle.standardError.write(Data("Long \(phase) #\(i+1) \(detail)\n".utf8))
          }
        }
        previous = frame
        lastIndex = i
      }
      if !frame.continuous { previous = nil }
    }
    gaps.sort()
    let times = frames.map(\.duration).sorted()
    func stats(_ samples: [Double]) -> String {
      let rank = Int(ceil(Double(samples.count) * 0.95)) - 1
      return String(format: "p95 %.3f max %.3f ms", samples[rank], samples.last ?? 0)
    }
    let over = times.filter { $0 > 1000 / 144.0 }.count
    if over > 0, let slowest = frames.indices.max(by: { frames[$0].duration < frames[$1].duration })
    {
      FileHandle.standardError.write(Data("Slowest \(phase) submission #\(slowest + 1)\n".utf8))
    }
    let wait = frames.map(\.wait).max() ?? 0
    let work = frames.map { $0.duration - $0.wait }.max() ?? 0
    let split = String(format: "acquire max %.3f other max %.3f ms", wait, work)
    let presented = frames.filter { $0.presented > 0 }.count
    var log =
      "Rune \(phase) \(count) frames, \(stats(times)), \(over) over 6.94 ms, \(split), presented \(presented)"
    if longestFallbackWait > 0 {
      log += String(format: ", async drawable wait max %.3f ms", longestFallbackWait * 1000)
    }
    if !gaps.isEmpty && hz > 0 {
      let missed = gaps.filter { $0 > 1500 / Double(hz) }.count
      log += ", \(hz) Hz intervals \(stats(gaps)), \(missed)/\(gaps.count) long"
    }
    FileHandle.standardError.write(Data((log + "\n").utf8))
  }
}
