import AppKit

// Model AppKit's reports during a restart without ordering a window in or taking focus.
private final class UpdateWindow: NSWindow {
  var covered = true
  var active = false
  var minimized = false
  override var occlusionState: NSWindow.OcclusionState { covered ? [] : .visible }
  override var isKeyWindow: Bool { active }
  override var isVisible: Bool { true }
  override var isMiniaturized: Bool { minimized }
}

@main
struct SurfaceCheck {
  @MainActor static func main() {
    let window = UpdateWindow(contentRect: .zero, styleMask: [.borderless], backing: .buffered, defer: true)
    window.alphaValue = 0
    window.active = true
    precondition(!window.canDrawSurface)
    // The stand-in went away. The window accepts shortcuts before the occlusion notification.
    window.alphaValue = 1
    precondition(window.canDrawSurface)
    window.minimized = true
    precondition(!window.canDrawSurface)
    window.minimized = false
    window.active = false
    precondition(!window.canDrawSurface)
    window.covered = false
    precondition(window.canDrawSurface)
    // The stand-in is not opaque, so AppKit may call the clear window behind it visible all along. No
    // display link is to start there: it would stall, with no occlusion change to start it again.
    window.alphaValue = 0
    precondition(window.canDrawSurface && !window.drivesDisplayLink)
    window.alphaValue = 1
    precondition(window.drivesDisplayLink)
    window.covered = true
    precondition(!window.drivesDisplayLink)
    restingLayer()
    restingWindow()
  }

  /// The window's layer lets its size go at rest, and has it back in the drawable of the next frame.
  @MainActor static func restingWindow() {
    guard let device = MTLCreateSystemDefaultDevice() else { return }
    WindowRest.restAfter = 0.2
    let layer = CAMetalLayer()
    layer.device = device
    let full = CGSize(width: 640, height: 400)
    layer.drawableSize = full
    WindowRest.drew(layer)
    precondition(layer.drawableSize == full, "a window that just drew keeps its size")
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.4))
    precondition(layer.drawableSize == CGSize(width: 1, height: 1), "a window at rest lets it go")
    precondition(layer.nextDrawable()?.texture.width == 640 && layer.drawableSize == full)
    // A window resized while it rested draws at its new size.
    WindowRest.drew(layer)
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 0.4))
    layer.drawableSize = CGSize(width: 320, height: 200)
    precondition(layer.nextDrawable()?.texture.width == 320)
  }

  /// A surface with nothing to show gives its window-sized drawables back, and gets their size again
  /// before it draws: Rune sizes a layer only when the window's own size changes.
  @MainActor static func restingLayer() {
    let layer = SurfaceLayer()
    let full = CGSize(width: 3456, height: 2168)
    layer.drawableSize = full
    layer.rest()
    precondition(layer.resting && layer.drawableSize == CGSize(width: 1, height: 1))
    // Asked twice, it still remembers the size it drew at.
    layer.rest()
    layer.wake()
    precondition(!layer.resting && layer.drawableSize == full)
    // Awake, a size Rune gave it stays.
    let resized = CGSize(width: 800, height: 600)
    layer.drawableSize = resized
    layer.wake()
    precondition(layer.drawableSize == resized)
  }
}
