import BarkDesktop
import BarkPages
import BarkRune

#if CHROMIUM
  import BarkChromium
#endif

/// The only native entry point that selects both a renderer and a page engine: WebKit's pages, and
/// Chromium's beside them in a build with Chromium (`HybridPages`, which routes by the `engine` tag).
@_cdecl("bark_attach")
public func attachHost(
  _ pointer: UnsafeMutableRawPointer, _ render: RuneDriver, _ read: RuneReader
) {
  #if CHROMIUM
    let pages = HybridPages(beside: WebKitPages())
  #else
    let pages = WebKitPages()
  #endif
  let ui = attach(pointer, render, read, isPage: pages.isPage)
  startHost(ui: ui, pages: pages)
}
