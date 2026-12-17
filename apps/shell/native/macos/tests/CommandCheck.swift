import Foundation

// The Swift half of the command contract (`commands.test.ts`): compiled with `Commands.swift`, it reads
// command lines on stdin and writes, for each, what the desktop made of it: `{"op", "id", "serial",
// "engine"}` when it reads it, or `{"refused"}` with why.
@main
struct CommandCheck {
  static func main() {
    while let text = readLine(strippingNewline: true) {
      let out: [String: Any]
      switch decodeCommand(Data(text.utf8)) {
      case .success(let command):
        out = [
          "op": command.op, "id": command.id, "serial": command.serial ?? NSNull(),
          "engine": command.engine ?? NSNull(),
        ]
      case .failure(let refusal):
        out = ["refused": refusal.description]
      }
      let data = (try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])) ?? Data("{}".utf8)
      print(String(decoding: data, as: UTF8.self))
    }
  }
}
