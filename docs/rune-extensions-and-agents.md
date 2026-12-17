# Extensions and agent control on Rune (design)

The Electron build had both. Its extensions came from `electron-chrome-extensions` on Chromium, and agent
control spoke the DevTools protocol to Chromium pages. Rune's pages are WKWebViews, so neither carries over.
This is the plan to bring both back on WebKit. Agent control is back (below), in WebKit's tabs and, since
Chromium came back as an engine ([Chromium in Rune](rune-chromium.md)), in Chromium's through the real
protocol. Chromium and WebKit share one extension installation in the hybrid browser.
[Chrome extensions](extensions.md) lists the supported WebKit packages and limitations.

## Agent control

### What it needs

Agent control (`packages/control`, and `apps/shell/src/control/*`, which went with the Electron shell in
`f037b2f` and comes back from `f037b2f^`) does most of its work in an injected page
script (`control/page-script.ts`: the snapshot, refs, filling, waiting). It reaches the page through
`Page.devTools` (`packages/engine`, the `DevTools` interface) with a narrow set of commands:

| Protocol command                                                   | Used for                         | WebKit equivalent                                                                                                                         |
| ------------------------------------------------------------------ | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `Page.createIsolatedWorld`, `Runtime.evaluate`, `DOM.describeNode` | run the page script apart        | `callAsyncJavaScript(_:arguments:in:in:)` in a `WKContentWorld` of Bark's own; `WKFrameInfo` per frame                                    |
| `Page.getFrameTree`, `Target.setAutoAttach` / attached / detached  | frames and popups                | `WKNavigationDelegate` frame info; popups through `WKUIDelegate.createWebViewWith`, which Bark already turns into tabs                    |
| `Page.captureScreenshot`, `Page.getLayoutMetrics`                  | pictures                         | `WKWebView.takeSnapshot(with:)` (a rect, a scale, `afterScreenUpdates`); sizes from the page script                                       |
| `Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`, `insertText` | trusted clicks and typing        | synthesized `NSEvent`s sent to the web view (trusted, as a person's); `insertText` through `NSTextInputClient`                            |
| `Page.javascriptDialogOpening` / `handleJavaScriptDialog`          | alerts, confirms, prompts        | `WKUIDelegate` `runJavaScriptAlertPanel…`, `…ConfirmPanel…`, `…TextInputPanel…`: answer from a queued agent decision                      |
| `DOM.setFileInputFiles`                                            | uploads                          | `WKUIDelegate.runOpenPanelWith`: hand over files the agent staged for that tab, instead of showing the panel                              |
| `Emulation.setDeviceMetricsOverride`, `setUserAgentOverride`       | device screenshots, styled shots | a hidden offscreen `WKWebView` of the device's size with `customUserAgent`; `pageZoom` for the pixel ratio                                |
| `Emulation.setTouchEmulationEnabled`, `setScrollbarsHidden`, focus | device fidelity                  | no touch emulation in WebKit: inject `ontouchstart` and the `pointer: coarse` media override in the page script; scrollbars hidden by CSS |

### Status

1. **Done: `DevTools` for WebKit pages**, in `engine/webkit/devtools.ts`, over one `agent` request per row
   of the table (`apps/shell/native/webkit/Agent.swift`); `control/pages.ts`, `devices.ts` and `shot/render.ts`
   are unchanged. Frames are reached through WebKit's frame tree (`_frames:`, each node's `WKFrameInfo`),
   named by their path of `window.frames` indexes from the main frame, so a cross-origin iframe's element
   in its parent gives its frame without a message the page could see. A command without an equivalent
   fails as `DevToolsFailed` naming it (`WebKit has no equivalent of …`), and so a `ControlError`.
   `Engine.automation` comes with it (`engine/portable/automation.ts`): offscreen pages for devices and
   styled shots, and the `run_code` script page, in memory, with a content rule that blocks every load.
2. **Done: the control socket is served from the Rune shell** (`serveControl` in
   `apps/shell/src/rune/Rune.ts`). The page adapter supplies the driver that enables `AgentControl`. The control tests
   are back and pass, with `engine/webkit/devtools.test.ts` for the mapping.
3. **Done: `bark` in the bundle.** `scripts/pack-rune.sh` puts the CLI at `Contents/Resources/bark`, and
   `dist/rune/shot-stage.js` (the 3D stage, which `scripts/rune.ts` builds) and `bark-security-key` beside
   `bark-shell` in `Contents/Resources/app`. **Install Command Line Tool…** and **Turn On Agent Control** are
   in the View menu.
4. **Verified with the CLI end to end** against `bun run dev` on a profile of its own (`BARK_PROFILE_DIR`):
   `snapshot -i` (both iframes, one cross-origin), `click`, `fill`, `fill-form` (text, checkbox, select,
   date), `type`, `press` (`Meta+a`, `Enter`, `Shift+Tab`), `select`, `hover`, `scroll`, `wait`, alerts,
   confirms and prompts, `upload`, screenshots of a background tab (viewport, `--full`, `--ref`),
   `screenshots -d mobile,laptop` and the four defaults, `shot` (flat, phone and laptop in 3D, tilted),
   and `run`. Every click and key reached the page with `isTrusted` true. Four devices take about 600 ms
   (each about 450 ms, side by side) against Chromium's 400; the other timings are in
   [Agents](agents.md#on-the-rune-app).
5. **Done: Chromium tabs, through the real protocol.** A Chromium page's `DevTools`
   (`engine/chromium/devtools.ts`) sends each command as an `agent` request, `protocol`, which
   `bark-chromium` gives the page's own DevTools agent (`send_dev_tools_message`), in the session it names;
   `watch` brings the page's events back on the line (`Protocol`, with their sessions) and holds its
   dialogs for the agent. CEF parses only answers from the page's own session, so `bark-chromium` reads a
   frame's answers whole (`on_dev_tools_message`). Agent control's own pages (devices, styled shots,
   `run_code`) stay WebKit's (`content/compose.ts`). The smoke run drives the check page in each engine through its
   `DevTools` (`engine/trial/agent.ts`): a script in an isolated world, a trusted press, a dialog answered,
   a picture, letting go. Verified with the CLI against a Chromium tab: `snapshot -i` into a cross-origin
   out-of-process iframe, `click` there and on the page (`isTrusted` true), `fill`, `type`, `press`,
   `confirm` and `prompt` answered with `dialog`, screenshots (viewport, `--full`, `--ref`, a background
   tab), `screenshots -d mobile,laptop` and `shot`.

### What it found

- **Background tabs.** A hidden view is pictured without waiting for a frame (`afterScreenUpdates` is off
  for it, or the snapshot would wait for a frame that never comes), and that is the page as it is.
- **Pictures past the viewport.** `takeSnapshot` paints only what is in the view: the rest of a full page
  came out blank. The view is made tall enough for a moment instead, as `captureBeyondViewport` does,
  and put back scrolled where it was.
- **Trusted input.** `NSEvent`s sent to the view's own methods (`mouseDown(with:)`, `keyDown(with:)`) reach
  a page in a tab that is not front-most, trusted; an answer waits until WebKit has handled them
  (`_doAfterProcessingAllPendingMouseEvents:`). Text goes through `NSTextInputClient.insertText`. A right
  click's menu is closed again as it opens.
- **Devices.** The pixel ratio is `_setOverrideDeviceScaleFactor:`, and a hidden window off the screen
  keeps the page drawing with WebKit's occlusion detection off. There is no touch emulation: the page
  script is told of touch, but CSS media queries for the pointer still see the Mac's.
- **WebP.** ImageIO cannot write it, so a picture asked for as WebP fails saying so.

## Extensions

The [hybrid implementation](extensions.md#running-the-same-package-in-two-engines) uses
`WKWebExtensionController` on macOS 15.4 and later. The Chromium adapter supplies installed
packages and WebKit runs a tested subset. See [the Chromium integration](extensions.md#chromium)
for the installation path and native messaging.
