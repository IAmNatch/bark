import AppKit
import BarkHost
import ObjectiveC

// Chromium pages beside WebKit's (`src/lib.rs`, the `bark-chromium` crate). Each page is a container view
// that the desktop places, stacks and hides as it does a `WKWebView`, with Chromium's own view filling it.
// What only Chromium can do (navigating, finding, a script's value) goes to Rust, in a build that has
// Chromium. Rust and Swift meet only through the `@_cdecl` functions here.

public typealias ChromiumCommand = @convention(c) (UnsafePointer<CChar>, UnsafeMutableRawPointer?) -> Void
private var chromiumCommand: ChromiumCommand?
/// The Chromium pages, by the shell's id for each.
private var chromiumViews = [Int: ChromiumView]()
/// Each Chromium page's dialogs (`PageDialogs`), from the first it shows until the page goes.
private var chromiumDialogs = [Int: PageDialogs]()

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

/// A container in no window, for a browser Chromium makes to clear a profile's data when no page of it is
/// open (`with_target`), lent as a page's is (`passRetained`) and given back with `bark_chromium_release`.
@_cdecl("bark_chromium_container")
public func chromiumContainer() -> UnsafeMutableRawPointer {
  let view = ChromiumView()
  view.wantsLayer = true
  return Unmanaged.passRetained(view).toOpaque()
}

/// The answer to a page's dialog, for Rust (`dialog` in `src/lib.rs`): whether its first button was
/// pressed, and what was typed.
public typealias ChromiumDialogDone = @convention(c) (UnsafeMutableRawPointer?, Bool, UnsafePointer<CChar>) -> Void

/// Shows a Chromium page's `alert`, `confirm`, `prompt` or the question before it leaves (`kind`), as a
/// sheet over its window as WebKit's are, and gives `done` the answer once, however it ends.
@_cdecl("bark_chromium_dialog")
public func chromiumDialog(
  _ id: Int, _ kind: UnsafePointer<CChar>, _ origin: UnsafePointer<CChar>,
  _ message: UnsafePointer<CChar>, _ fill: UnsafePointer<CChar>,
  _ context: UnsafeMutableRawPointer?, _ done: ChromiumDialogDone
) {
  let kind = String(cString: kind)
  let answer = { (accepted: Bool, text: String) in text.withCString { done(context, accepted, $0) } }
  guard let view = chromiumViews[id] else { return answer(false, "") }
  let dialogs = chromiumDialogs[id] ?? PageDialogs()
  chromiumDialogs[id] = dialogs
  let address = URLComponents(string: String(cString: origin))
  let secure = address?.scheme != "http"
  let title = PageDialogs.title(
    host: address?.host ?? "", port: address?.port ?? 0, secure: secure, mainFrame: true)
  let message = String(cString: message)
  switch kind {
  case "prompt":
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 24))
    field.stringValue = String(cString: fill)
    dialogs.ask(view, title: title, message, buttons: ["OK", "Cancel"], field: field) { accepted in
      answer(accepted, accepted ? field.stringValue : "")
    }
  case "confirm":
    dialogs.ask(view, title: title, message, buttons: ["OK", "Cancel"]) { answer($0, "") }
  case "leave":
    dialogs.ask(
      view, title: "Leave this page?", "Changes you made may not be saved.",
      buttons: ["Leave", "Stay"]
    ) { answer($0, "") }
  default:
    dialogs.ask(view, title: title, message, buttons: ["OK"]) { _ in answer(true, "") }
  }
}

/// A Chromium page's dialogs are over: it went, or Chromium dropped them (`on_reset_dialog_state`).
@_cdecl("bark_chromium_dismiss")
public func chromiumDismiss(_ id: Int) {
  chromiumDialogs.removeValue(forKey: id)?.dismiss()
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

/// Handles a command that names `engine: "chromium"`. AppKit's part of a page (where its container is,
/// whether it shows, its corners) is done here, and everything else is Chromium's. A command for a page
/// that is gone is dropped; Rust answers a request's `serial`.
private func chromiumPage(_ cmd: Object) {
  guard let op = cmd["op"] as? String, let id = cmd["id"] as? Int else { return }
  guard let send = chromiumCommand else {
    if op == "create" {
      chromiumEmit("Failed", id, ["message": "This build of Bark has no Chromium"])
    } else if let serial = cmd["serial"] as? Int {
      chromiumEmit("Result", serial, ["value": NSNull(), "error": "This build of Bark has no Chromium"])
    }
    return
  }
  // Rust reads the command as the shell wrote it.
  guard let data = try? JSONSerialization.data(withJSONObject: cmd),
    let json = String(data: data, encoding: .utf8)
  else { return }
  let forward = { (view: UnsafeMutableRawPointer?) in json.withCString { send($0, view) } }
  if op == "create" {
    let view = ChromiumView()
    view.wantsLayer = true
    chromiumViews[id] = view
    // Rust holds the container until Chromium is done with it (`bark_chromium_release`).
    forward(Unmanaged.passRetained(view).toOpaque())
    return
  }
  let view = chromiumViews[id]
  switch op {
  // The desktop follows the window with the container (`followWindow`) once it has its frame.
  case "bounds": view?.frame = cmd.rect
  case "visible":
    view?.isHidden = cmd["value"] as? Bool != true
    // What the page waited to ask is shown once it is.
    chromiumDialogs[id]?.advance()
  case "testClick":
    if let view { testClick(view, cmd) }
  case "radius":
    view?.layer?.cornerRadius = cmd.number("value")
    view?.layer?.masksToBounds = true
  case "focus":
    guard let view else { return }
    view.window?.makeFirstResponder(view.subviews.first ?? view)
    forward(nil)
  case "dispose":
    // The container leaves the window now, and is let go once Chromium's browser is gone from it.
    chromiumDismiss(id)
    view?.removeFromSuperview()
    chromiumViews.removeValue(forKey: id)
    forward(nil)
  // Chromium draws its own page's background.
  case "background": break
  default: forward(nil)
  }
}

/// A smoke run's press on the page, delivered by AppKit as a person's is, as on a WebKit page: what a
/// script dispatches carries no modifier keys, so only this shows where a ⌘-click opens its link, and
/// only a real press lets a page start playing. The point is from the page's top left.
private func testClick(_ view: ChromiumView, _ cmd: Object) {
  guard smokeRun, let window = view.window else { return }
  let location = view.convert(NSPoint(x: cmd.number("x"), y: cmd.number("y")), to: nil)
  var keys: NSEvent.ModifierFlags = []
  if cmd["command"] as? Bool == true { keys.insert(.command) }
  if cmd["shift"] as? Bool == true { keys.insert(.shift) }
  for type: NSEvent.EventType in [.leftMouseDown, .leftMouseUp] {
    if let event = NSEvent.mouseEvent(
      with: type, location: location, modifierFlags: keys,
      timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
      context: nil, eventNumber: 1, clickCount: 1, pressure: 1)
    {
      window.sendEvent(event)
    }
  }
}

/// Chromium's pages, as the desktop stacks them: each page's container, which is what a reader stops at.
/// Chromium's helper processes are its own, and Memory Saver weighs its pages at the default.
public struct ChromiumPages: PageHost {
  public init() {}
  public func processIds() -> Set<Int> { [] }
  public func view(_ id: Int) -> NSView? { chromiumViews[id] }
  public func isPage(_ view: NSView) -> Bool { view is ChromiumView }
  public func receive(_ command: Object) { chromiumPage(command) }
  public func deferStack(_ window: Int, pages: [Int], resume: @escaping () -> Void) -> Bool { false }
}

/// Chromium's pages beside another engine's on one line. A command goes to Chromium when it names
/// `engine: "chromium"`, whatever its id, and to `others` otherwise; nothing else decides.
public struct HybridPages: PageHost {
  let chromium = ChromiumPages()
  let others: any PageHost
  public init(beside others: any PageHost) { self.others = others }
  public func processIds() -> Set<Int> { others.processIds().union(chromium.processIds()) }
  public func view(_ id: Int) -> NSView? { chromium.view(id) ?? others.view(id) }
  public func isPage(_ view: NSView) -> Bool { chromium.isPage(view) || others.isPage(view) }
  public func receive(_ command: Object) {
    if command["engine"] as? String == "chromium" {
      chromium.receive(command)
    } else {
      others.receive(command)
    }
  }
  public func deferStack(_ window: Int, pages: [Int], resume: @escaping () -> Void) -> Bool {
    chromium.deferStack(window, pages: pages, resume: resume)
      || others.deferStack(window, pages: pages, resume: resume)
  }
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
