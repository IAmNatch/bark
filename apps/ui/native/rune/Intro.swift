import AVFoundation
import AppKit
import BarkHost
import QuartzCore

// Rune paints the complete cover. Mask only its transparent overlay surface so
// opening the eye reveals the live page, even when it is a separate native view.
final class IntroEffects {
  // Beside the shell's bundle: in the app's Resources/app (`scripts/pack-rune.sh`), or in the
  // workspace's dist/rune, the folder above the executable's.
  private let assets =
    Bundle.main.bundleURL.pathExtension == "app"
    ? Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/app")
    : URL(fileURLWithPath: CommandLine.arguments[0])
      .deletingLastPathComponent().deletingLastPathComponent()
  private var player: AVAudioPlayer?
  private var specks: [CGImage] = []
  private let smoke = smokeRun
  /// A smoke run or a headless one plays the intro without a sound.
  private var muted: Bool { smoke || headless }
  private var opening = false
  private var duration = 0.8
  private var covered = false
  private weak var screen: NSScreen?

  // AVAudioPlayer can synchronously start the output device or seek the MP3.
  // Keep the entire player lifecycle off AppKit and order skips behind playback.
  private let audio = DispatchQueue(label: "bark.intro.audio", qos: .userInitiated)
  func sound(_ action: String, onboarding: Bool = false) {
    audio.async { [self] in
      switch action {
      case "prepare":
        let url = assets.appendingPathComponent(onboarding ? "welcome.mp3" : "intro.mp3")
        if player?.url != url {
          player = try? AVAudioPlayer(contentsOf: url)
        }
        if let player {
          if player.isPlaying { player.stop() }
          if player.currentTime > 0 { player.currentTime = 0 }
          player.volume = muted ? 0 : 1
          player.prepareToPlay()
        }
      case "play":
        let playing = player?.play() == true
        if smoke {
          FileHandle.standardError.write(Data("Intro audio playback \(playing)\n".utf8))
        }
      case "fade":
        if player?.isPlaying == true { player?.setVolume(0, fadeDuration: 0.3) }
      default: break
      }
    }
  }

  // A temporary screen-sized cover avoids creating a Space and preserves an existing fullscreen window.
  private var restore: DispatchWorkItem?
  private func coverScreen(_ window: NSWindow?, active: Bool) {
    guard active else {
      restore?.perform()
      return
    }
    guard !headless, !smoke, restore == nil, let window, let screen = window.screen,
      !window.styleMask.contains(.fullScreen)
    else { return }
    let frame = window.frame
    let level = window.level
    let reset = DispatchWorkItem { [weak self, weak window] in
      self?.restore?.cancel()
      self?.restore = nil
      window?.level = level
      window?.setFrame(frame, display: true)
    }
    restore = reset
    // Restore even if the shell disconnects before the invitation.
    DispatchQueue.main.asyncAfter(deadline: .now() + 8, execute: reset)
    window.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 1)
    window.setFrame(screen.frame, display: true)
  }

  func phase(
    _ phase: String, on layer: CALayer, replay: Bool, onboarding: Bool, window: NSWindow?,
    duration: Double
  ) {
    coverScreen(window, active: onboarding && (phase == "Covering" || phase == "Building"))
    let screen = window?.screen
    self.screen = screen
    self.duration = duration
    opening = phase == "Opening"
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    layer.mask = nil
    CATransaction.commit()
    let prepare = phase == "Covering" || (phase == "Building" && !covered)
    covered = phase == "Covering"
    // A replacement panel can interrupt a replay before the cover fades in.
    // Opacity and the radial mask both belong to the shared Metal layer.
    if phase.isEmpty || !replay || opening { layer.removeAnimation(forKey: "introCover") }
    if prepare {
      if replay && !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
        let cover = CABasicAnimation(keyPath: "opacity")
        cover.fromValue = 0
        cover.toValue = 1
        cover.duration = 0.18
        cover.timingFunction = CAMediaTimingFunction(name: .easeOut)
        cover.matchDisplay(screen)
        layer.add(cover, forKey: "introCover")
      }
      sound("prepare", onboarding: onboarding)
      if specks.isEmpty {
        specks = (1...3).compactMap {
          NSImage(contentsOf: assets.appendingPathComponent("intro-specks-\($0).png"))?
            .cgImage(forProposedRect: nil, context: nil, hints: nil)
        }
        if smoke {
          FileHandle.standardError.write(Data("Intro grain masks \(specks.count)\n".utf8))
        }
      }
    }
    if opening { reveal(layer) }
  }

  // The same notice comes for every accessibility display option. A fade already there stays:
  // starting it again would show the faded cover once more.
  private weak var faded: CALayer?
  func reduceMotion(_ layer: CALayer) {
    if opening && NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
      && (faded == nil || layer.mask !== faded)
    {
      fade(layer)
    }
  }

  private func fade(_ layer: CALayer) {
    let mask = CALayer()
    faded = mask
    mask.frame = layer.bounds
    mask.backgroundColor = NSColor.black.cgColor
    mask.opacity = 0
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 1
    fade.toValue = 0
    fade.duration = 0.3
    fade.timingFunction = CAMediaTimingFunction(name: .easeIn)
    fade.matchDisplay(screen)
    mask.add(fade, forKey: "fade")
    layer.mask = mask
  }

  private func reveal(_ layer: CALayer) {
    let box = layer.bounds
    guard !box.isEmpty else { return }
    if NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { return fade(layer) }
    let eye = CGPoint(x: box.midX - 26.3475, y: box.midY - 32.7375)
    let end = max(box.width, box.height) * 0.8
    let cover = CALayer()
    cover.frame = box
    // Each moving ring adds a denser layer of the original grain. Core Animation
    // interpolates matching paths without sending per-frame commands to the host.
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    // Rune leans only the dog toward this fixed eye. The mask stays in
    // window coordinates so the paper and the wordmark never zoom.
    for i in 0...specks.count {
      let ring = CAShapeLayer()
      ring.frame = box
      ring.fillRule = .evenOdd
      let extra = CGFloat(i) * 20
      func path(_ radius: CGFloat) -> CGPath {
        let p = CGMutablePath()
        p.addRect(box)
        p.addEllipse(
          in: CGRect(x: eye.x - radius, y: eye.y - radius, width: radius * 2, height: radius * 2))
        return p
      }
      let open = CABasicAnimation(keyPath: "path")
      open.fromValue = path(4.9725 + extra)
      ring.path = path(end + extra)
      open.toValue = ring.path
      open.duration = duration
      open.timingFunction = CAMediaTimingFunction(controlPoints: 0.7, 0, 0.25, 1)
      open.matchDisplay(screen)
      ring.add(open, forKey: "open")
      if i < specks.count {
        let tiles = CAReplicatorLayer()
        tiles.frame = box
        tiles.instanceCount = Int(ceil(box.height / 256))
        tiles.instanceTransform = CATransform3DMakeTranslation(0, 256, 0)
        let strip = CAReplicatorLayer()
        strip.frame = CGRect(x: 0, y: 0, width: box.width, height: 256)
        strip.instanceCount = Int(ceil(box.width / 256))
        strip.instanceTransform = CATransform3DMakeTranslation(256, 0, 0)
        let tile = CALayer()
        tile.frame = CGRect(x: 0, y: 0, width: 256, height: 256)
        tile.contents = specks[i]
        strip.addSublayer(tile)
        tiles.addSublayer(strip)
        tiles.mask = ring
        cover.addSublayer(tiles)
      } else {
        cover.addSublayer(ring)
      }
    }
    layer.mask = cover
    CATransaction.commit()
  }
}
