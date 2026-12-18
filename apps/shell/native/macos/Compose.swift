import BarkDesktop
import BarkHost
import BarkPages
import BarkRune

#if CHROMIUM
  import BarkChromium
#endif

/// The only native entry point that selects both a renderer and the page engines: those this build has,
/// each under its tag, on one line (`EnginePages`). WebKit's always, and Chromium's in a build with
/// Chromium (`#if CHROMIUM`); the shell says which of them it uses.
@_cdecl("bark_attach")
public func attachHost(
  _ pointer: UnsafeMutableRawPointer, _ render: RuneDriver, _ wheel: RuneWheel,
  _ textState: RuneTextState, _ read: RuneReader, _ capture: RuneCapture
) {
  var engines: [(tag: String, pages: any PageHost)] = []
  #if CHROMIUM
    let chromium = EngineLine(tag: "chromium")
    engines.append((chromium.tag, ChromiumPages(line: chromium)))
  #endif
  let webKit = EngineLine(tag: "webkit")
  engines.append((webKit.tag, WebKitPages(line: webKit)))
  let pages = EnginePages(engines)
  let ui = attach(pointer, render, wheel, textState, read, capture, isPage: pages.isPage)
  startHost(ui: ui, pages: pages)
}
