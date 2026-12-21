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
  }
}
