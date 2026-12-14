import BarkPages
import BarkRune

/// The only native entry point that selects both a renderer and a page engine.
@_cdecl("bark_attach")
public func attachHost(
  _ pointer: UnsafeMutableRawPointer, _ render: RuneDriver, _ read: RuneReader
) {
  attach(pointer, render, read, pages: WebKitPages())
}
