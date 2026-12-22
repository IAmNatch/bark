import AppKit

// The orb's film and the layers it plays in, without a window.
@main struct OrbCheck {
  static func main() {
    film()
    stage()
  }

  static func film() {
    for light in [false, true] {
      let look = OrbLook(accent: 0x7C5CFF, light: light, pixels: 32)
      guard let film = OrbStudio().draw(look) else { fatalError("no film") }
      let cell = OrbFilm.cell(look)
      precondition(film.image.width == cell * OrbFilm.columns && film.image.height == cell * OrbFilm.rows)
      precondition(OrbFilm.places.count == OrbFilm.frames && OrbFilm.places.allSatisfy { $0.maxX <= 1.0001 && $0.maxY <= 1.0001 })
      let bytes = [UInt8](film.image.dataProvider!.data! as Data)
      let row = film.image.bytesPerRow
      func place(_ frame: Int, _ x: Int, _ y: Int) -> Int {
        (frame / OrbFilm.columns * cell + y) * row + (frame % OrbFilm.columns * cell + x) * 4
      }
      func alpha(_ frame: Int, _ x: Int, _ y: Int) -> UInt8 { bytes[place(frame, x, y) + 3] }
      // A sixteenth of the pixels tells one frame from another.
      func change(_ a: Int, _ b: Int) -> Int {
        var sum = 0
        for y in stride(from: 0, to: cell, by: 4) {
          for x in stride(from: 0, to: cell, by: 4) {
            let (from, to) = (place(a, x, y), place(b, x, y))
            for channel in 0..<4 { sum += abs(Int(bytes[from + channel]) - Int(bytes[to + channel])) }
          }
        }
        return sum
      }
      // The ball is whole and its corners are clear, in every frame.
      for frame in 0..<OrbFilm.frames {
        precondition(alpha(frame, cell / 2, cell / 2) == 255 && alpha(frame, 0, 0) == 0, "frame \(frame)")
      }
      // It moves in every frame, and its end meets its start with no more than a usual step.
      let steps = (0..<OrbFilm.frames - 1).map { change($0, $0 + 1) }
      precondition(steps.min()! > 0, "it stands still")
      precondition(change(OrbFilm.frames - 1, 0) <= steps.max()!, "its end does not meet its start")
    }
  }

  static func stage() {
    let stage = OrbStage(frame: NSRect(x: 0, y: 0, width: 300, height: 600))
    let list = CGRect(x: 8, y: 100, width: 200, height: 300)
    func show(_ key: UInt64, _ y: CGFloat, _ accent: UInt32 = 0x7C5CFF) {
      stage.show(
        key, box: CGRect(x: 20, y: y, width: 16, height: 16), cut: list, alpha: 0.5, size: 16, accent: accent, light: false)
    }
    func settle() {
      let give = Date(timeIntervalSinceNow: 10)
      while !stage.playing {
        precondition(Date() < give, "the film never came")
        RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.02))
      }
    }
    show(1, 150)
    show(2, 392)
    settle()
    precondition(stage.count == 2 && stage.hitTest(NSPoint(x: 28, y: 158)) == nil)
    let clip = stage.layer!.sublayers![1]
    let ball = clip.sublayers![0]
    // Half under its list's end, it is cut there, and stays where Rune drew it.
    precondition(clip.masksToBounds && clip.frame == list && ball.opacity == 0.5)
    precondition(clip.convert(CGPoint(x: ball.frame.midX, y: ball.frame.midY), to: stage.layer) == CGPoint(x: 28, y: 400))
    if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion {
      precondition(ball.animation(forKey: "orb")?.preferredFrameRateRange.maximum == Float(OrbFilm.rate))
    }
    // A theme's dial: the last colour is the one it ends in.
    let first = ball.contents as AnyObject
    for step in 0..<20 { show(1, 150, UInt32(step)); show(2, 392, UInt32(step)) }
    settle()
    precondition(ball.contents as AnyObject !== first)
    for key: UInt64 in [1, 2] {
      stage.show(key, box: .zero, cut: .zero, alpha: 0, size: 16, accent: 0, light: false)
    }
    precondition(stage.count == 0 && stage.layer!.sublayers?.isEmpty != false)
  }
}
