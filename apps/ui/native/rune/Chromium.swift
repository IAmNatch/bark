import AppKit
import ObjectiveC

// Chromium pages beside WebKit's (`src/chromium.rs`). Each page is a container view that AppKit places,
// stacks, rounds and hides as it does a `WKWebView`, with Chromium's own view filling it. What only
// Chromium can do (navigating, finding, a script's value) goes to Rust, in a build that has Chromium.

public typealias ChromiumCommand = @convention(c) (UnsafePointer<CChar>, UnsafeMutableRawPointer?) -> Void
private var chromiumCommand: ChromiumCommand?
/// The Chromium pages, by the shell's id for each.
var chromiumViews = [Int: ChromiumView]()

final class ChromiumView: NSView {
  override var isFlipped: Bool { true }
  override func didAddSubview(_ subview: NSView) {
    super.didAddSubview(subview)
    subview.frame = bounds
    subview.autoresizingMask = [.width, .height]
  }
}

/// Rust gives the function a Chromium command goes to, once the window is up and the build has Chromium.
@_cdecl("bark_chromium_install")
public func chromiumInstall(_ command: ChromiumCommand) {
  chromiumCommand = command
}

/// Whether `NSApplication.sendEvent` is under way, which Chromium asks the app (`CrAppProtocol`).
private var handlingSendEvent = false

/// Gives Rune's `NSApp` what Chromium asks of the app it runs in: `CefAppProtocol`, whose methods say
/// whether an event is being sent, and a `sendEvent:` that says so. The class is winit's, so its methods
/// are added as it runs rather than by subclassing it.
/// Whether the app says what it uses `permission` for, as a WebKit page's asking does (`described`).
@_cdecl("bark_chromium_described")
public func chromiumDescribed(_ permission: UnsafePointer<CChar>) -> Bool {
  described(String(cString: permission))
}

/// The name of the app that opens `url`, as a copy Rust frees, or none.
@_cdecl("bark_chromium_app_for")
public func chromiumAppFor(_ url: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
  guard let url = URL(string: String(cString: url)),
    let app = NSWorkspace.shared.urlForApplication(toOpen: url)
  else { return nil }
  return strdup(FileManager.default.displayName(atPath: app.path))
}

/// Opens a link in its app, once the person let it (`external`).
@_cdecl("bark_chromium_open")
public func chromiumOpen(_ url: UnsafePointer<CChar>) {
  if let url = URL(string: String(cString: url)) { NSWorkspace.shared.open(url) }
}

@_cdecl("bark_chromium_app")
public func chromiumApp() {
  guard let app = NSApp, let type: AnyClass = object_getClass(app) else { return }
  let isHandling: @convention(block) (AnyObject) -> ObjCBool = { _ in ObjCBool(handlingSendEvent) }
  let setHandling: @convention(block) (AnyObject, ObjCBool) -> Void = { _, value in
    handlingSendEvent = value.boolValue
  }
  class_addMethod(
    type, sel_registerName("isHandlingSendEvent"), imp_implementationWithBlock(isHandling), "B@:")
  class_addMethod(
    type, sel_registerName("setHandlingSendEvent:"), imp_implementationWithBlock(setHandling),
    "v@:B")
  for name in ["CrAppProtocol", "CrAppControlProtocol", "CefAppProtocol"] {
    let found =
      objc_getProtocol(name)
      ?? {
        guard let made = objc_allocateProtocol(name) else { return nil }
        objc_registerProtocol(made)
        return made
      }()
    if let found { class_addProtocol(type, found) }
  }
  let send = #selector(NSApplication.sendEvent(_:))
  guard let original = class_getInstanceMethod(type, send) else { return }
  typealias Send = @convention(c) (AnyObject, Selector, NSEvent) -> Void
  let previous = unsafeBitCast(method_getImplementation(original), to: Send.self)
  let sending: @convention(block) (AnyObject, NSEvent) -> Void = { app, event in
    let was = handlingSendEvent
    handlingSendEvent = true
    previous(app, send, event)
    handlingSendEvent = was
  }
  let replacement = imp_implementationWithBlock(sending)
  // The class's own `sendEvent:` is replaced, or one is added over the one it inherits.
  if !class_addMethod(type, send, replacement, method_getTypeEncoding(original)) {
    method_setImplementation(original, replacement)
  }
}

/// Handles the command when it is a Chromium page's, or names Chromium: `true` when it did.
func chromiumPage(_ op: String, _ id: Int, _ cmd: Object, _ json: UnsafePointer<CChar>) -> Bool {
  let named = cmd["engine"] as? String == "chromium"
  if op == "create" && named {
    guard let send = chromiumCommand else {
      emit("Failed", id, ["message": "This build of Bark has no Chromium"])
      return true
    }
    let view = ChromiumView()
    view.wantsLayer = true
    chromiumViews[id] = view
    send(json, Unmanaged.passUnretained(view).toOpaque())
    return true
  }
  // A session's request of Chromium's: its cookies and its data.
  if named {
    if let send = chromiumCommand {
      send(json, nil)
    } else if let serial = cmd["serial"] as? Int {
      reply(serial, nil, invalid)
    }
    return true
  }
  // A download of Chromium's, which has a negative id as its pages do.
  if op.hasPrefix("download"), let download = cmd["download"] as? Int, download < 0 {
    chromiumCommand?(json, nil)
    return true
  }
  guard let view = chromiumViews[id] else { return false }
  switch op {
  case "bounds": view.frame = cmd.rect
  case "visible": view.isHidden = cmd["value"] as? Bool != true
  case "radius":
    view.layer?.cornerRadius = cmd.number("value")
    view.layer?.masksToBounds = true
  case "focus":
    view.window?.makeFirstResponder(view.subviews.first ?? view)
    chromiumCommand?(json, nil)
  case "dispose":
    chromiumCommand?(json, nil)
    view.removeFromSuperview()
    chromiumViews.removeValue(forKey: id)
  // Chromium draws its own page's background.
  case "background": break
  default: chromiumCommand?(json, nil)
  }
  return true
}
