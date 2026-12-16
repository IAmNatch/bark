import AppKit
import BarkHost

// Bark sends the full menu whenever it changes. A selection returns as app-action to
// rune/Rune.ts, where Bark routes the action to the focused window.
//
// A shortcut is shown beside its action, but the keyboard's are `shortcut`'s in `AppHost.swift`, which
// takes each key first: the menu bar never runs an action from a key, so none runs twice, and a key
// that monitor leaves (in a Little Arc, say) stays the page's. AppKit's own items (Copy, Hide, Quit,
// Minimize) keep their keys, and the Edit menu's run from the keyboard too (`editKey`).

private enum Picked {
  case action(String)
  case select(String, Int)
}

private final class Choice: NSObject {
  let picked: Picked
  let enabled: Bool
  init(_ picked: Picked, enabled: Bool) {
    self.picked = picked
    self.enabled = enabled
  }
}

/// A shortcut as macOS writes it (`⇧⌘C`) as AppKit's key and modifiers, or `nil` for none.
func menuKey(_ glyphs: String?) -> (key: String, modifiers: NSEvent.ModifierFlags)? {
  guard let glyphs, !glyphs.isEmpty else { return nil }
  var modifiers: NSEvent.ModifierFlags = []
  var key = ""
  for glyph in glyphs {
    switch glyph {
    case "⌃": modifiers.insert(.control)
    case "⌥": modifiers.insert(.option)
    case "⇧": modifiers.insert(.shift)
    case "⌘": modifiers.insert(.command)
    case "⇥": key = "\t"
    case "⌫": key = "\u{8}"
    case "←": key = String(Character(UnicodeScalar(NSLeftArrowFunctionKey)!))
    case "→": key = String(Character(UnicodeScalar(NSRightArrowFunctionKey)!))
    default: key = String(glyph).lowercased()
    }
  }
  return key.isEmpty ? nil : (key, modifiers)
}

/// What AppKit does itself for each of the shell's roles, sent along the responder chain.
private let roles: [String: Selector] = [
  "about": #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
  "hide": #selector(NSApplication.hide(_:)),
  "hideOthers": #selector(NSApplication.hideOtherApplications(_:)),
  "unhide": #selector(NSApplication.unhideAllApplications(_:)),
  "quit": #selector(NSApplication.terminate(_:)),
  "undo": Selector(("undo:")),
  "redo": Selector(("redo:")),
  "cut": #selector(NSText.cut(_:)),
  "copy": #selector(NSText.copy(_:)),
  "paste": #selector(NSText.paste(_:)),
  "pasteAndMatchStyle": #selector(NSTextView.pasteAsPlainText(_:)),
  "delete": #selector(NSText.delete(_:)),
  "selectAll": #selector(NSText.selectAll(_:)),
  "startSpeaking": #selector(NSTextView.startSpeaking(_:)),
  "stopSpeaking": #selector(NSTextView.stopSpeaking(_:)),
  "minimize": #selector(NSWindow.performMiniaturize(_:)),
  "zoom": #selector(NSWindow.performZoom(_:)),
  "front": #selector(NSApplication.arrangeInFront(_:)),
]

/// The roles whose keys edit what has the keyboard (⌘A, ⌘C and the rest), which `editKey` runs.
private let editing: Set<String> = [
  "undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "delete", "selectAll",
]

public final class AppMenu: NSObject, NSMenuItemValidation {
  public static let shared = AppMenu()

  /// The Edit menu's items with a key, as last installed.
  private var editItems: [NSMenuItem] = []

  /// Runs the Edit item `event` is the key of, as the menu bar would, and says whether there was one
  /// that could act. A page's view hands a ⌘ key to its page first, and neither engine gave one the page
  /// left back to the menu bar: ⌘A and ⌘C did nothing in a page. The keyboard monitor runs it before any
  /// view (`AppHost.swift`), for a WebKit page, Rune's fields and a panel's; a WebKit page still sees the
  /// `copy`, `cut` and `paste` events the action fires. A Chromium page has the key first and gives back
  /// what it leaves (`bark_edit_key`).
  public func editKey(_ event: NSEvent) -> Bool {
    // Chromium hands back a modifier's own press too, which has no characters to ask for.
    guard event.type == .keyDown else { return false }
    let held = event.modifierFlags.intersection([.command, .option, .control, .shift])
    guard held.contains(.command), let typed = event.charactersIgnoringModifiers?.lowercased(),
      let item = editItems.first(where: {
        $0.keyEquivalent == typed
          && $0.keyEquivalentModifierMask.intersection([.command, .option, .control, .shift]) == held
      }),
      let action = item.action
    else { return false }
    // To what has the keyboard of the key's window, as the menu bar sends it in the key window: a
    // window a key reaches need not be key (a headless run's, behind another app).
    var responder = (event.window ?? NSApp.keyWindow)?.firstResponder
    while let each = responder, !each.responds(to: action) { responder = each.nextResponder }
    guard let target = responder else { return false }
    if let validator = target as? NSMenuItemValidation, !validator.validateMenuItem(item) {
      return false
    }
    if !(target is NSMenuItemValidation), let validator = target as? NSUserInterfaceValidations,
      !validator.validateUserInterfaceItem(item)
    {
      return false
    }
    return NSApp.sendAction(action, to: target, from: item)
  }

  /// Puts up the menus the shell sent (`appMenu`), in place of those there were.
  public func install(_ cmd: Object) {
    editItems = []
    let bar = NSMenu(title: "Main Menu")
    for menu in cmd["menus"] as? [Object] ?? [] {
      let title = menu["title"] as? String ?? ""
      let built = NSMenu(title: title)
      fill(built, menu["items"] as? [Object] ?? [])
      let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      holder.submenu = built
      bar.addItem(holder)
      switch menu["special"] as? String {
      case "window": NSApp.windowsMenu = built
      case "help": NSApp.helpMenu = built
      default: break
      }
    }
    NSApp.mainMenu = bar
  }

  private func fill(_ menu: NSMenu, _ items: [Object]) {
    for item in items {
      let title = item["title"] as? String ?? ""
      switch item["kind"] as? String {
      case "separator": menu.addItem(.separator())
      case "submenu":
        let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        let submenu = NSMenu(title: title)
        fill(submenu, item["items"] as? [Object] ?? [])
        holder.submenu = submenu
        menu.addItem(holder)
      case "role":
        let name = item["role"] as? String ?? ""
        if name == "services" {
          let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
          let services = NSMenu(title: title)
          holder.submenu = services
          NSApp.servicesMenu = services
          menu.addItem(holder)
        } else if let action = roles[name] {
          let entry = shown(NSMenuItem(title: title, action: action, keyEquivalent: ""), item)
          if editing.contains(name) && !entry.keyEquivalent.isEmpty { editItems.append(entry) }
          menu.addItem(entry)
        }
      case "action":
        guard let action = item["action"] as? String else { continue }
        menu.addItem(chosen(title, .action(action), item))
      case "select":
        guard let target = item["target"] as? String, let index = item["index"] as? Int else {
          continue
        }
        let entry = chosen(title, .select(target, index), item)
        entry.state = item["checked"] as? Bool == true ? .on : .off
        menu.addItem(entry)
      default: break
      }
    }
  }

  private func chosen(_ title: String, _ picked: Picked, _ item: Object) -> NSMenuItem {
    let entry = NSMenuItem(title: title, action: #selector(choose(_:)), keyEquivalent: "")
    entry.target = self
    entry.representedObject = Choice(picked, enabled: item["enabled"] as? Bool ?? true)
    return shown(entry, item)
  }

  private func shown(_ entry: NSMenuItem, _ item: Object) -> NSMenuItem {
    if let (key, modifiers) = menuKey(item["shortcut"] as? String) {
      entry.keyEquivalent = key
      entry.keyEquivalentModifierMask = modifiers
    }
    return entry
  }

  /// Whether Bark's item can be chosen: as the shell said, and never by a key, which is the keyboard
  /// monitor's to run or to leave to the page (`shortcut` in `AppHost.swift`).
  public func validateMenuItem(_ item: NSMenuItem) -> Bool {
    guard let choice = item.representedObject as? Choice else { return true }
    if NSApp.currentEvent?.type == .keyDown { return false }
    return choice.enabled
  }

  @objc private func choose(_ sender: NSMenuItem) {
    guard let choice = sender.representedObject as? Choice else { return }
    switch choice.picked {
    case .action(let action): FileHandle.standardOutput.write(Data("app-action \(action)\n".utf8))
    case .select(let target, let index):
      FileHandle.standardOutput.write(Data("select-at \(target) \(index)\n".utf8))
    }
  }
}

/// A key a Chromium page had first and left (`on_key_event` in `chromium/src/macos.rs`): an Edit menu key
/// runs its item, as the menu bar would. Says whether one ran.
@_cdecl("bark_edit_key")
public func editKey(_ event: UnsafeMutableRawPointer) -> Bool {
  AppMenu.shared.editKey(Unmanaged<NSEvent>.fromOpaque(event).takeUnretainedValue())
}
