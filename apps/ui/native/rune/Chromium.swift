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
  // A reader stops on the page, as on a `WKWebView`, and finds Chromium's tree of it inside.
  override func isAccessibilityElement() -> Bool { true }
  override func accessibilityRole() -> NSAccessibility.Role? { .group }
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

/// Whether `NSApp`'s class was given Chromium's methods: adding them twice would wrap `sendEvent:` twice.
private var chromiumAppReady = false

/// Gives Rune's `NSApp` what Chromium asks of the app it runs in: `CefAppProtocol`, whose methods say
/// whether an event is being sent, and a `sendEvent:` that says so. The class is winit's, so its methods
/// are added as it runs rather than by subclassing it.
@_cdecl("bark_chromium_app")
public func chromiumApp() {
  guard !chromiumAppReady, let app = NSApp, let type: AnyClass = object_getClass(app) else { return }
  chromiumAppReady = true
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

/// Gives back the container `create` handed Rust (`passRetained`), once Chromium's browser is gone from it
/// or was never made: until then CEF may still hold the view. A page whose browser went without the shell
/// letting it go leaves the window too.
@_cdecl("bark_chromium_release")
public func chromiumRelease(_ id: Int, _ pointer: UnsafeMutableRawPointer) {
  let view = Unmanaged<ChromiumView>.fromOpaque(pointer).takeRetainedValue()
  if chromiumViews[id] === view {
    chromiumViews.removeValue(forKey: id)
    view.removeFromSuperview()
  }
}

/// Takes Chromium's view out of the container, as the close of a browser whose view is a child of the app's
/// own asks (`do_close`): the view goes, and the browser with it (`on_before_close`).
@_cdecl("bark_chromium_teardown")
public func chromiumTeardown(_ pointer: UnsafeMutableRawPointer) {
  let view = Unmanaged<ChromiumView>.fromOpaque(pointer).takeUnretainedValue()
  // In a pool of its own, so the view goes now even where no run loop turns to drain one, as when the
  // app quits (`shutdown` in `chromium.rs`).
  autoreleasepool { view.subviews.forEach { $0.removeFromSuperview() } }
}

/// What Swift itself says of a Chromium page or request, tagged as everything Chromium says is.
private func chromiumEmit(_ tag: String, _ id: Int, _ fields: Object) {
  var tagged = fields
  tagged["engine"] = "chromium"
  emit(tag, id, tagged)
}

/// Handles every command that names `engine: "chromium"`, and only those: `true` when it did. AppKit's
/// part of a page (where its container is, whether it shows, its corners) is done here, and everything
/// else is Chromium's. A command for a page that is gone is dropped; Rust answers a request's `serial`.
func chromiumPage(_ op: String, _ id: Int, _ cmd: Object, _ json: UnsafePointer<CChar>) -> Bool {
  guard cmd["engine"] as? String == "chromium" else { return false }
  guard let send = chromiumCommand else {
    if op == "create" {
      chromiumEmit("Failed", id, ["message": "This build of Bark has no Chromium"])
    } else if let serial = cmd["serial"] as? Int {
      chromiumEmit("Result", serial, ["value": NSNull(), "error": "This build of Bark has no Chromium"])
    }
    return true
  }
  if op == "create" {
    let view = ChromiumView()
    view.wantsLayer = true
    chromiumViews[id] = view
    // Rust holds the container until Chromium is done with it (`bark_chromium_release`).
    send(json, Unmanaged.passRetained(view).toOpaque())
    return true
  }
  let view = chromiumViews[id]
  switch op {
  case "bounds":
    guard let view else { return true }
    view.frame = cmd.rect
    followWindow(view)
  case "visible": view?.isHidden = cmd["value"] as? Bool != true
  case "radius":
    view?.layer?.cornerRadius = cmd.number("value")
    view?.layer?.masksToBounds = true
  case "focus":
    guard let view else { return true }
    view.window?.makeFirstResponder(view.subviews.first ?? view)
    send(json, nil)
  case "dispose":
    // The container leaves the window now, and is let go once Chromium's browser is gone from it.
    view?.removeFromSuperview()
    chromiumViews.removeValue(forKey: id)
    send(json, nil)
  // Chromium draws its own page's background.
  case "background": break
  default: send(json, nil)
  }
  return true
}

/// Gives Rust WebKit's script for where a page's icon may be (`iconCandidates`), as a copy Rust frees.
@_cdecl("bark_chromium_icon_script")
public func chromiumIconScript() -> UnsafeMutablePointer<CChar>? {
  strdup(iconCandidates)
}

/// Fetches the first of the addresses a Chromium page gave (a JSON array) that is a picture, as WebKit's
/// pages' icons are (`fetchIcon`), and hands `done` the picture, or an empty string for none.
@_cdecl("bark_chromium_icon")
public func chromiumIcon(
  _ candidates: UnsafePointer<CChar>,
  _ context: UnsafeMutableRawPointer?,
  _ done: @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>) -> Void
) {
  let text = Data(String(cString: candidates).utf8)
  let found = (try? JSONSerialization.jsonObject(with: text)) as? [String] ?? []
  fetchIcon(found.filter { $0.utf8.count <= 65536 }.prefix(5).map { $0 }) { picture in
    (picture ?? "").withCString { done(context, $0) }
  }
}
