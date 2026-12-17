import AppKit
import BarkHost
import Darwin
import MachO

// Chromium's videos in Bark's Picture in Picture player (`PictureInPicturePlayer`), in a CEF build with
// Bark's patch (`chromium/patches/picture-in-picture.patch`): Chromium hands each video that enters Picture
// in Picture to the player set with `bark_pip_set_player`, and the player's commands go back through
// `bark_pip_command`. Stock CEF has neither, and draws its own window.

private typealias SetPlayer = @convention(c) (UnsafeRawPointer?) -> Void
private typealias Command = @convention(c) (Int64, Int32, Double) -> Void
private typealias Open = @convention(c) (Int64, Int32, Int32) -> Void
private typealias Frame = @convention(c) (Int64, UnsafePointer<UInt8>?, Int32, Int32, Int32) -> Void
private typealias Playback = @convention(c) (Int64, Int32, Double, Double, Double) -> Void
private typealias Close = @convention(c) (Int64) -> Void

/// `bark_pip_command`, once the player is set.
private var command: Command?
/// The videos in Picture in Picture, by Chromium's session for each.
private var videos = [Int64: ChromiumVideo]()

/// A Chromium video in the player: its commands are Chromium's (`BarkPipCommand`).
private final class ChromiumVideo: PictureInPictureVideo {
  let session: Int64
  init(session: Int64) { self.session = session }
  func play() { command?(session, 0, 0) }
  func pause() { command?(session, 1, 0) }
  func seek(to seconds: Double) { command?(session, 2, seconds) }
  func close() { command?(session, 3, 0) }
  func returnToPage() { command?(session, 4, 0) }
}

private let open: Open = { session, width, height in
  let video = ChromiumVideo(session: session)
  videos[session] = video
  PictureInPicturePlayer.shared.open(video, size: CGSize(width: Int(width), height: Int(height)))
}

private let frame: Frame = { session, pixels, width, height, stride in
  guard let video = videos[session], let pixels else { return }
  PictureInPicturePlayer.shared.show(
    video, pixels: UnsafeRawPointer(pixels), width: Int(width), height: Int(height), stride: Int(stride))
}

private let playback: Playback = { session, state, position, duration, rate in
  guard let video = videos[session] else { return }
  let playback: PictureInPicturePlayback = state == 0 ? .playing : state == 2 ? .ended : .paused
  PictureInPicturePlayer.shared.update(
    video, playback: playback, position: position, duration: duration, rate: rate)
}

private let close: Close = { session in
  guard let video = videos.removeValue(forKey: session) else { return }
  PictureInPicturePlayer.shared.close(video)
}

/// The player as `BarkPipPlayer` lays it out: four C functions, in order. Kept for the process.
private let player: UnsafeMutableRawPointer = {
  let functions = UnsafeMutableRawPointer.allocate(
    byteCount: 4 * MemoryLayout<UnsafeRawPointer>.stride, alignment: MemoryLayout<UnsafeRawPointer>.alignment)
  let each = [
    unsafeBitCast(open, to: UnsafeRawPointer.self), unsafeBitCast(frame, to: UnsafeRawPointer.self),
    unsafeBitCast(playback, to: UnsafeRawPointer.self), unsafeBitCast(close, to: UnsafeRawPointer.self),
  ]
  for (index, function) in each.enumerated() {
    functions.storeBytes(
      of: function, toByteOffset: index * MemoryLayout<UnsafeRawPointer>.stride, as: UnsafeRawPointer.self)
  }
  return functions
}()

/// The Chromium Embedded Framework this process loaded, which CEF opens on its own (`RTLD_LOCAL`), so its
/// functions are found in it alone.
private func loadedFramework() -> UnsafeMutableRawPointer? {
  for index in 0..<_dyld_image_count() {
    guard let name = _dyld_get_image_name(index),
      String(cString: name).hasSuffix("/Chromium Embedded Framework")
    else { continue }
    return dlopen(name, RTLD_LAZY | RTLD_NOLOAD)
  }
  return nil
}

/// Sets Bark's player for Chromium's videos, when the framework has Bark's patch: called once Chromium's
/// context is up (`on_context_initialized`). `BARK_CHROMIUM_PIP=chromium` keeps Chromium's own window.
@_cdecl("bark_chromium_picture_in_picture")
public func installChromiumPictureInPicture() {
  guard ProcessInfo.processInfo.environment["BARK_CHROMIUM_PIP"] != "chromium",
    let framework = loadedFramework(),
    let set = dlsym(framework, "bark_pip_set_player"),
    let run = dlsym(framework, "bark_pip_command")
  else {
    if ProcessInfo.processInfo.environment["BARK_PIP_TRACE"] == "1" {
      FileHandle.standardError.write(Data("[pip] Chromium keeps its own player\n".utf8))
    }
    return
  }
  if ProcessInfo.processInfo.environment["BARK_PIP_TRACE"] == "1" {
    FileHandle.standardError.write(Data("[pip] Chromium's videos float in Bark's player\n".utf8))
  }
  command = unsafeBitCast(run, to: Command.self)
  unsafeBitCast(set, to: SetPlayer.self)(UnsafeRawPointer(player))
}
