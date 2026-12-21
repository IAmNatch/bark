import AppKit
import ObjectiveC

// Intercept both AppKit entry points before Bark wraps them. No window is ever ordered in,
// including if the headless guard regresses and forwards the key-window request unchanged.
@main
struct HeadlessCheck {
  @MainActor static func main() {
    precondition(headless)
    let app = NSApplication.shared
    precondition(app.activationPolicy() != .regular)
    let window = NSWindow(
      contentRect: .zero, styleMask: [.titled], backing: .buffered, defer: true)
    var orders = [String]()
    func record(_ selector: Selector, _ name: String) {
      guard let method = class_getInstanceMethod(NSWindow.self, selector) else {
        fatalError("Missing window method")
      }
      let spy: @convention(block) (NSWindow, Any?) -> Void = { _, _ in orders.append(name) }
      method_setImplementation(method, imp_implementationWithBlock(spy))
    }
    record(#selector(NSWindow.makeKeyAndOrderFront(_:)), "key")
    record(#selector(NSWindow.orderFront(_:)), "front")
    installHeadless()
    window.makeKeyAndOrderFront(nil)
    print(orders.joined(separator: ","))
    precondition(!window.isVisible && !window.isKeyWindow)
    precondition(window.alphaValue == 0 && window.ignoresMouseEvents)
  }
}
