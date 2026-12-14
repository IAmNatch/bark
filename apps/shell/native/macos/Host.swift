import AppKit

/// The window stacks opaque page views alongside its own UI. Only the engine knows their concrete type.
public protocol PageHost {
  func processIds() -> Set<Int>
  func view(_ id: Int) -> NSView?
  func isPage(_ view: NSView) -> Bool
  func receive(_ command: Object)
  /// An engine may defer stacking while a page is in its own full-screen window.
  func deferStack(_ window: Int, pages: [Int], resume: @escaping () -> Void) -> Bool
}

public protocol FileDragView: NSView {
  func pressTaken(at point: NSPoint)
}

/// UI owned by the renderer. The desktop arranges its surfaces alongside opaque page views.
public protocol RendererHost {
  var container: NSView { get }
  func surface(_ id: Int) -> (any FileDragView)?
  func stackChanged(_ window: NSWindow?)
  func layoutChanged()
  func receive(_ op: String, _ id: Int, _ command: Object, _ window: NSWindow)
}

// Only the parent owns stdin. Web pages never receive this transport.
public typealias Object = [String: Any]
public func emit(_ tag: String, _ id: Int, _ fields: Object = [:]) {
  var event = fields
  event["_tag"] = tag
  event["id"] = id
  guard var line = try? JSONSerialization.data(withJSONObject: event) else { return }
  line.append(10)
  FileHandle.standardOutput.write(line)
}
public func reply(_ id: Int, _ value: Any? = nil, _ error: Error? = nil) {
  var result: Object = ["value": value ?? NSNull()]
  if let error { result["error"] = error.localizedDescription }
  if !JSONSerialization.isValidJSONObject(result) {
    result = ["value": NSNull(), "error": "Unsupported JavaScript result"]
  }
  emit("Result", id, result)
}
public let invalid = URLError(.unsupportedURL)
extension Dictionary where Key == String, Value == Any {
  public func number(_ key: String) -> CGFloat {
    CGFloat((self[key] as? NSNumber)?.doubleValue ?? 0)
  }
  public var rect: NSRect {
    let r = self["rect"] as? Object ?? [:]
    return NSRect(
      x: r.number("x"), y: r.number("y"), width: r.number("width"), height: r.number("height"))
  }
}

/// The picture as `width` by `height` BGRA pixels (premultiplied, little-endian first: B, G, R, A in
/// memory), scaled to fill them, or `nil` when it cannot be drawn.
public func bgraPixels(_ image: CGImage, width: Int, height: Int) -> Data? {
  guard width > 0, height > 0 else { return nil }
  var bytes = Data(count: width * height * 4)
  let drawn = bytes.withUnsafeMutableBytes { buffer -> Bool in
    guard
      let context = CGContext(
        data: buffer.baseAddress, width: width, height: height, bitsPerComponent: 8,
        bytesPerRow: width * 4,
        space: CGColorSpace(name: CGColorSpace.sRGB) ?? CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue
          | CGBitmapInfo.byteOrder32Little.rawValue)
    else { return false }
    context.interpolationQuality = .high
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return true
  }
  return drawn ? bytes : nil
}
