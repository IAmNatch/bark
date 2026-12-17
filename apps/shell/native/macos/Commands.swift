import Foundation

/// A command line from the shell, as the desktop reads it before anything acts on it: a JSON object with
/// a string `op` and an integer `id`, and, where they are given, an integer `serial` and a string
/// `engine`. Each op's own fields are read where it is handled; the line as a whole is checked here, so
/// one the shell got wrong is reported (`CommandRefusal`) rather than dropped unseen.
///
/// It stands alone, Foundation only, so the contract test (`commands.test.ts`) compiles it with the
/// shell's fixture of every command.
public struct NativeCommand {
  public let op: String
  public let id: Int
  public let serial: Int?
  public let engine: String?
  public let fields: [String: Any]
  /// The line as the shell wrote it, for a side that reads it itself (Chromium's, in Rust).
  public let line: Data
}

/// Why a command line could not be read, with what of it could be: enough to answer a request that
/// waits (`serial`), or a page that waits to be made (`create`).
public struct CommandRefusal: LocalizedError, CustomStringConvertible {
  public let op: String?
  public let id: Int?
  public let serial: Int?
  public let engine: String?
  public let reason: String
  public init(op: String?, id: Int?, serial: Int?, engine: String?, reason: String) {
    self.op = op
    self.id = id
    self.serial = serial
    self.engine = engine
    self.reason = reason
  }
  public var description: String {
    "The native host could not read the shell's \(op ?? "unnamed") command: \(reason)"
  }
  public var errorDescription: String? { description }
}

/// An integer as JSON gives it: a number with no fraction, never `true` or `false` (which Foundation
/// would read as 1 and 0).
private func integer(_ value: Any?) -> Int? {
  guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
  return number as? Int
}

public func decodeCommand(_ data: Data) -> Result<NativeCommand, CommandRefusal> {
  guard let parsed = try? JSONSerialization.jsonObject(with: data) else {
    return .failure(CommandRefusal(op: nil, id: nil, serial: nil, engine: nil, reason: "it is not JSON"))
  }
  guard let fields = parsed as? [String: Any] else {
    return .failure(CommandRefusal(op: nil, id: nil, serial: nil, engine: nil, reason: "it is not an object"))
  }
  let op = fields["op"] as? String
  let id = integer(fields["id"])
  let serial = integer(fields["serial"])
  let engine = fields["engine"] as? String
  func refuse(_ reason: String) -> Result<NativeCommand, CommandRefusal> {
    .failure(CommandRefusal(op: op, id: id, serial: serial, engine: engine, reason: reason))
  }
  guard let op else { return refuse("`op` is missing or not a string") }
  guard let id else { return refuse("`id` is missing or not an integer") }
  if fields["serial"] != nil, serial == nil { return refuse("`serial` is not an integer") }
  if fields["engine"] != nil, engine == nil { return refuse("`engine` is not a string") }
  return .success(NativeCommand(op: op, id: id, serial: serial, engine: engine, fields: fields, line: data))
}
