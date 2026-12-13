import AppKit
import QuartzCore

extension NSColor {
  fileprivate convenience init(_ hex: String) {
    let n = UInt32(hex.dropFirst(), radix: 16) ?? 0
    self.init(
      srgbRed: CGFloat(n >> 16) / 255, green: CGFloat((n >> 8) & 255) / 255,
      blue: CGFloat(n & 255) / 255, alpha: 1)
  }
}

// A sibling of the web surfaces, so even a toast over a link leaves the link clickable.
// AppKit composites the spring and the rolling number without waking the shell renderer.
final class ToastSurface: NSView {
  private let pill = NSView()
  private let icon = NSImageView()
  private let check = NSImageView()
  private let label = NSTextField(labelWithString: "")
  private let tint = CAGradientLayer()
  private var current: Int?
  private var zoom: Int?
  weak var surface: NSView?
  private var anchor: NSView?
  private var reduced: Bool { NSWorkspace.shared.accessibilityDisplayShouldReduceMotion }
  override func hitTest(_ point: NSPoint) -> NSView? { nil }

  override init(frame: NSRect) {
    super.init(frame: frame)
    isHidden = true
    wantsLayer = true
    pill.wantsLayer = true
    pill.layer?.shadowOpacity = 0.17
    pill.layer?.shadowRadius = 6
    pill.layer?.shadowOffset = CGSize(width: 0, height: -3)
    tint.borderWidth = 0.5
    tint.cornerCurve = .continuous
    pill.layer?.addSublayer(tint)
    addSubview(pill)
    for view in [label, icon, check] { pill.addSubview(view) }
    check.image = NSImage(systemSymbolName: "checkmark.circle.fill", accessibilityDescription: nil)
    check.wantsLayer = true
    check.layer?.cornerRadius = 7
    setAccessibilityElement(true)
    setAccessibilityRole(.staticText)
  }

  required init?(coder: NSCoder) { nil }

  func place() {
    guard !isHidden, current != nil, let anchor, let parent = superview else { return }
    // The parked overlay still receives the shell's exact active-split or page toast bounds.
    frame = parent.convert(anchor.frame, from: surface)
    let h: CGFloat = zoom == nil ? 40 : 32
    let width = min(
      bounds.width - 32, ceil(label.intrinsicContentSize.width) + (zoom == nil ? 55 : 44))
    let x = zoom == nil ? (bounds.width - width) / 2 : bounds.width - 16 - width
    pill.frame = NSRect(x: round(x), y: 16, width: width, height: h)
    let radius: CGFloat = zoom == nil ? 12 : 10
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    tint.frame = pill.bounds
    tint.cornerRadius = radius
    pill.layer?.shadowPath = CGPath(
      roundedRect: pill.bounds, cornerWidth: radius, cornerHeight: radius, transform: nil)
    CATransaction.commit()
    icon.frame = NSRect(x: zoom == nil ? 12 : 10, y: h / 2 - 9, width: 18, height: 18)
    check.frame = NSRect(x: 21, y: 6, width: 14, height: 14)
    let left: CGFloat = zoom == nil ? 38 : 32
    label.frame = NSRect(
      x: left, y: floor((h - label.intrinsicContentSize.height) / 2),
      width: width - left - 10, height: label.intrinsicContentSize.height)
  }

  private func stopMotion() {
    pill.layer?.removeAllAnimations()
    label.layer?.removeAllAnimations()
    check.layer?.removeAllAnimations()
  }
  func updateMotion() {
    if reduced {
      stopMotion()
      isHidden = current == nil
      pill.alphaValue = 1
    }
  }

  func update(_ cmd: Object) {
    guard let id = cmd["serial"] as? Int, let text = cmd["text"] as? String,
      let page = cmd["overlay"] as? Int, let view = surfaces[page]
    else {
      let leaving = current != nil
      current = nil
      anchor = nil
      if reduced || cmd["interrupt"] as? Bool == true {
        stopMotion()
        isHidden = true
      } else if leaving {
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak self] in
          if self?.current == nil { self?.isHidden = true }
        }
        let exit = CABasicAnimation(keyPath: "transform.translation.y")
        exit.fromValue = pill.layer?.presentation()?.transform.m42 ?? 0
        pill.layer?.removeAnimation(forKey: "rise")
        exit.toValue = zoom == nil ? -4 : 4
        exit.duration = 0.14
        exit.matchDisplay(window?.screen)
        pill.layer?.add(exit, forKey: "exit")
        NSAnimationContext.runAnimationGroup { context in
          context.duration = 0.14
          pill.animator().alphaValue = 0
        }
        CATransaction.commit()
      }
      return
    }
    let fresh = id != current
    let previous = zoom
    current = id
    anchor = view
    zoom = cmd["zoom"] as? Int
    let ink = NSColor(cmd["ink"] as? String ?? "#202020")
    let background = NSColor(cmd["surface"] as? String ?? "#ffffff")
    let accent = NSColor(cmd["accent"] as? String ?? "#167247")
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    tint.colors = [
      background.blended(withFraction: 0.04, of: .black)!.cgColor,
      background.blended(withFraction: 0.06, of: .white)!.cgColor,
    ]
    tint.borderColor = ink.withAlphaComponent(0.13).cgColor
    check.layer?.backgroundColor = background.cgColor
    CATransaction.commit()
    icon.image = NSImage(
      systemSymbolName: cmd["symbol"] as? String ?? "link", accessibilityDescription: nil)
    icon.contentTintColor = ink
    check.contentTintColor = accent
    check.isHidden = zoom != nil
    label.font =
      zoom == nil
      ? .systemFont(ofSize: 13, weight: .medium)
      : .monospacedDigitSystemFont(ofSize: 13, weight: .medium)
    label.textColor = ink
    label.wantsLayer = true
    if !reduced && !fresh, let zoom, let previous, zoom != previous {
      let roll = CATransition()
      roll.type = .push
      roll.subtype = zoom > previous ? .fromTop : .fromBottom
      roll.duration = 0.18
      roll.timingFunction = CAMediaTimingFunction(name: .easeOut)
      roll.matchDisplay(window?.screen)
      label.layer?.add(roll, forKey: "number")
    }
    label.stringValue = text
    let announcement = zoom == nil ? text : "Zoom " + text
    setAccessibilityLabel(announcement)
    if fresh || previous != zoom, let window {
      NSAccessibility.post(
        element: window, notification: .announcementRequested,
        userInfo: [
          .announcement: announcement, .priority: NSAccessibilityPriorityLevel.medium.rawValue,
        ])
    }
    isHidden = false
    place()
    guard fresh else { return }
    stopMotion()
    pill.alphaValue = 1
    guard !reduced else { return }
    let rise = CASpringAnimation(keyPath: "transform.translation.y")
    rise.fromValue = zoom == nil ? -12 : 9
    rise.toValue = 0
    rise.stiffness = 340
    rise.damping = 25
    rise.duration = zoom == nil ? 0.52 : 0.42
    rise.matchDisplay(window?.screen)
    pill.layer?.add(rise, forKey: "rise")
    let pop = CASpringAnimation(keyPath: "transform.scale")
    pop.fromValue = 0.95
    pop.toValue = 1
    pop.stiffness = 360
    pop.damping = 24
    pop.duration = rise.duration
    pop.matchDisplay(window?.screen)
    pill.layer?.add(pop, forKey: "scale")
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 0
    fade.toValue = 1
    fade.duration = 0.14
    fade.matchDisplay(window?.screen)
    pill.layer?.add(fade, forKey: "fade")
    if zoom == nil {
      pop.beginTime = CACurrentMediaTime() + 0.18
      pop.fromValue = 0.6
      pop.fillMode = .backwards
      pop.matchDisplay(window?.screen)
      check.layer?.add(pop, forKey: "check")
      fade.beginTime = pop.beginTime
      fade.fillMode = .backwards
      fade.matchDisplay(window?.screen)
      check.layer?.add(fade, forKey: "checkFade")
    }
  }

  func probe() -> String {
    if isHidden { return "hidden" }
    guard pill.frame.width > 0, bounds.contains(pill.frame), window != nil,
      superview?.bounds.contains(convert(pill.frame, to: superview)) == true,
      hitTest(.zero) == nil
    else { return "invalid" }
    let keys =
      (pill.layer?.animationKeys() ?? []) + (label.layer?.animationKeys() ?? [])
      + (check.layer?.animationKeys() ?? [])
    return label.stringValue + " " + (reduced ? "reduced" : keys.joined(separator: ","))
  }
}
