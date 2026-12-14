# The Rune host

The shipping combination is macOS, Rune, and Chromium with WebKit beside it ([Pages in Chromium](#pages-in-chromium)).
`BARK_ENGINE=webkit`, or a build without Chromium, runs WebKit alone. The in-memory host runs the same
[browser](../apps/shell/src/browser.ts) in tests. It can exercise other desktop configurations.
There is no production Windows or Linux host in this tree.

## Ownership

- Bark owns tabs, profiles, permissions, window roles and shortcut behavior. It uses
  [service contracts](../packages/engine/src/Engine.ts) and publishes state through
  [the protocol](../packages/protocol/src/state.ts). A page engine never chooses an action for a key.
- The [Effect UI components](../apps/ui/src/App.ts) consume that state. [Rune](../apps/ui/src/rune)
  draws them and returns input. Each UI surface has an explicit role, independent of creation order.
  Only in-process UI documents can send UI messages and request profile resources.
- The [portable host](../apps/shell/src/engine/portable/platform.ts) handles view lifetimes,
  readiness and sessions. The [native transport](../apps/shell/src/engine/portable/native.ts)
  matches replies to requests. The [WebKit adapter](../apps/shell/src/engine/webkit/bridge.ts)
  declares page capabilities, translates errors and manages its credential helper. The
  [Chromium adapter](../apps/shell/src/engine/chromium/engine.ts) declares Chromium's.
- The [macOS entry point](../apps/shell/src/macos/main.ts) selects the renderer and engine.
  [Swift composition](../apps/shell/native/macos/Compose.swift) supplies the corresponding
  [page host](../apps/shell/native/macos/Host.swift). The build compiles the desktop, Rune,
  WebKit and Chromium as separate Swift modules. The desktop routes commands and stacks opaque views.
  [Rune](../apps/ui/native/rune/Window.swift) implements `RendererHost`. It receives a predicate
  for accessibility traversal and has no access to the page engine’s commands or the desktop module.

## From a tab action to the window

Each profile has a [sidebar store](../packages/browser-state/src/store.ts). Dispatching an action produces
a new sidebar state and tells the shell which files changed. The shell owns the live pages, group metadata,
storage and clocks. The [view reconciler](../apps/shell/src/view-reconciler.ts) uses the current selection
and split to place native views. It keeps a hidden page attached during a snapshot and cancels that
pending detach if the user selects the page again.

The [UI publisher](../apps/shell/src/ui-updates.ts) compares the current browser state with the last
state sent to each UI document. A new document receives a snapshot. Later updates carry changed fields,
changed tab rows and, when rows move, appear or disappear, an ordered list of tab IDs. Each document
tracks its own revision independently of the store. A missing revision or invalid set of IDs makes
[the UI bridge](../apps/ui/src/ShellBridge.ts) request a fresh snapshot for that document.

## Native Effect UI on macOS

Run `bun run dev` with Bun, Node 24, a current Rust toolchain and the Xcode command line tools.
`bun run dev:rune` is an explicit alias. Use `bun run build` followed by `bun run start` to reuse a
build. The launcher accepts an HTTP or HTTPS address. A fresh profile starts with the native [intro and onboarding](intro.md). Press ⌘T to open the palette, ⌘L to change
location and ⌘S to toggle the sidebar.

Runs from the workspace store settings and tabs in `~/Library/Application Support/Bark Rune`, the
installed app in `~/Library/Application Support/Bark` (the Electron app's folder, whose files it reads:
[Updates](updates.md#from-the-electron-bark)), and either in `BARK_PROFILE_DIR` when it is set. One process at a time can open that directory. On macOS 14 and later each
persistent profile uses its own WebKit website data store. Older systems keep website data in memory.
`bun run dev --smoke` starts a local check page and discards its temporary profile on quit.

[Rune](https://github.com/anomalyco/rune) draws the shell with Metal. The [mount](../apps/ui/src/rune/Shell.ts)
runs the Effect UI [App](../apps/ui/src/App.ts). Its [host](../apps/ui/src/rune/Host.ts)
uses the HTML vocabulary as a tree of named parts, keeps handlers in Node and sends only changed
elements and removed IDs to Rust. The host rejects inline CSS. The [Rune build](../apps/shell/scripts/rune.ts)
rejects imports of stylesheets and Effect UI's DOM host.

The [native styles](../apps/ui/src/rune/Styles.ts) use Bark's [style language](../packages/mod-ui/src/style.ts).
Add a recipe for a named part there. The shared resolver expands spacing and font tokens. The active theme supplies color roles.
The shell adds geometry for individual edges, window drag regions, hover and press feedback.
The [theme](../apps/ui/src/theme.ts) supplies ink, accent and backdrop colors. The
[SVGs](../apps/ui/src/glyphs) are embedded into the native binary at build time. Rune has no stylesheet
parser.

The [native host](../apps/ui/native/rune/src/main.rs) lays out favorites, profiles, folders and tabs.
Long Today lists use virtual rows. Rune handles hover, focus, editing and drag capture locally.
Menu anchors and drop positions come from the drawn rectangles. A theme edit updates a shared palette.
The [backdrop](../apps/ui/native/rune/src/backdrop.rs) keeps the gradient and noise tile separate, so
moving the grain dial changes opacity without regenerating either texture. The tile stays at the same
scale while the window resizes.

The [AppKit adapter](../apps/shell/native/macos/AppHost.swift) stacks website views with
[embedded Rune views](../apps/ui/native/rune/Surface.swift). Each overlay, Little Arc toolbar and
detached command gets a [document](../apps/ui/src/rune/Document.ts) with its own Effect UI subscriptions,
key handlers and Metal layer. The [panel recipes](../apps/ui/src/rune/Panels.ts) position popovers
from Rune's hit rectangles. WebKit draws website content including the live page inside a Little Arc
or Peek window.
[Native toasts](../apps/ui/native/rune/Toast.swift) sit above the page, pass clicks
through, announce their text to assistive technology and respect Reduce Motion.

- Press ⌃⌥⌘N on an HTTP or HTTPS page to open it in Little Arc. Choose Open in Bark, press ⌘O or use
  the green window button to move its page into the main window.
- A pinned tab's link to another site that opens in a new tab appears in Peek. WebKit supplies the
  configuration for [sized popup windows](../apps/shell/native/webkit/Popups.swift) so the page can maintain
  its opener relationship.
- Press ⌘+ or ⌘− to zoom. Repeated zoom changes update the number in place. Opening a popover
  dismisses the readout immediately.

The Rune development executable opens Desktop & Dock for the default browser step. macOS requires
a registered browser app to appear in that picker. The development executable cannot register itself.

### Native mods and motion

Each mounted mod runs its bundle in a separate [JavaScriptCore helper](../apps/ui/native/rune/Widget.swift).
Its [Effect UI adapter](../packages/mod-ui/src/rune.ts) sends control trees to the
[widget host](../apps/ui/src/rune/Widgets.ts). The host checks IDs, nesting, size and message rate.
It assigns native IDs and binds state writes to the mounting profile and installation. Rune clips each
widget to its allotted space and resolves Bark styles against the current theme. These surfaces use no
iframe or stylesheet. JavaScript has no DOM, Node or network bindings. The helper is a separate process
without an additional macOS App Sandbox entitlement.

The trial supports the Bark kit and the eight Tessera controls exposed by the mod SDK. Custom DOM
mounts, CSS, browser APIs and some control variants such as custom badge imagery have no native
equivalent yet.

The native side reads the icon a page declares once it has loaded, and its `/favicon.ico` when it
declares none, with a request that carries no cookies ([`PageEngine.swift`](../apps/shell/native/webkit/PageEngine.swift)).
The shell passes a small PNG through the [profile resource bridge](../apps/ui/src/rune/Pictures.ts).
A page with no icon says so, and the tab drops the icon of the page it left. Rune uses a monogram when
the site has no icon or the browser cannot read it. The same bridge supplies saved page snapshots and file
thumbnails. App icons ship with the native renderer.

A WebKit page [downloads](downloads.md) what its server sends as an attachment or in a kind it cannot
show, and a link with the `download` attribute. The native side holds each one until the shell says
where it goes, so a file the person has yet to be asked about writes nothing. It arrives as
`<name>.part` beside its place and takes its name once it is whole
([`portable/downloads.ts`](../apps/shell/src/engine/portable/downloads.ts)). A download the shell starts
itself (Retry) goes to the address out of sight in the profile's store, as a tab would, so the site
gets its cookies. The macOS desktop handles file dragging and Dock progress.

Bark builds window shortcuts and the [macOS menu bar](../apps/shell/src/macos/app-menu.ts)
from the [action registry](../packages/protocol/src/actions.ts). The [native menu](../apps/shell/native/macos/Menu.swift)
sends choices to Bark, which handles them for the focused window.
AppKit matches only the keys registered for that window. ⌥⌘N creates a folder. Embedded editors send marked text and selections through Rune's
input method support. A display link advances the sidebar and page together, starting a reversal
from the current position. Reduce Motion applies the final position immediately.

[Rune transitions](../apps/ui/native/rune/src/motion.rs) give each surface the origin, travel and
timing the retired web stylesheet gave it: springs are fitted to its curves, and an anchored panel opens about the
`pivot` its layout names. A patch lands at once unless it moves something that should travel, and the
decision is taken once per frame, so a still patch cannot stop a surface that opened in the same frame.
Tabs glide when their arrangement changes, which the app marks with the `tabs` view transition, and
folders fold in place. Profile panes follow horizontal wheel input and settle on release. Reduce Motion
keeps the fades and drops the travel. Progress, toggle and menu animations run in Rune without
per-frame JavaScript updates.

### Pages in WebKit

A page's Back and Forward list is WebKit's. A swipe, the page's own `history.back()` and a page restored
from WebKit's cache move along it without the shell asking, and `pushState`, `replaceState` and a
fragment change it with no word to the navigation delegate. The [native side](../apps/shell/native/webkit/Pages.swift)
compares the list with what it last saw (`Trail`) and says of every commit and every move within a
document whether it added an entry, rewrote the current one or moved by a number of entries. The
[view](../apps/shell/src/engine/portable/view.ts) applies that step to its own history, so Back,
Forward, the address and each entry's title stay right. Where the shell itself sent the page, the entry
it named wins. A load that WebKit ends without telling the delegate (a cached page restored mid-load, a
stopped load) is ended from `isLoading`, so no tab spins for ever.

- A tab that closes, or that Memory Saver puts to sleep, leaves its `interactionState` with the native
  side (64 pages at most, in memory). The entry it showed carries a token for it, and restoring that
  history gives the page back its list and scroll position, and what WebKit saved of its forms. Nothing
  of this is written to disk: after a restart a tab reloads its address.
- Zoom belongs to the site, as in Chromium: every page of a host in a profile has the size the last one
  was given, in each tab, and a profile that is not private keeps the sizes in `site-zoom.json`
  ([`zoom.ts`](../apps/shell/src/engine/portable/zoom.ts)). Pinch to zoom and smart magnify are on.
- Two-finger swipes go back and forward.
- The user agent is Safari's, with the installed Safari's version, since sites turn features off for a
  WebKit that names no browser.
- `window.close()` closes the tab where WebKit allows a page to close itself, and never the window.
- Developer Tools opens WebKit's inspector in the window, and "Inspect Element" is in the page's menu.
  Safari's Develop menu lists the pages under Bark too.
- View Page Source opens a `view-source:` tab: the page fetched again with the profile's cookies and
  shown as numbered lines (`SourcePages` in [`PageEngine.swift`](../apps/shell/native/webkit/PageEngine.swift)).
  Only the shell can send a page there.
- Camera, microphone and location are asked of the site's settings, or its tab's prompt, as on Chromium
  ([`questions.ts`](../apps/shell/src/engine/portable/questions.ts)). macOS gives them only to an app
  whose bundle says why it uses them, so the bare executable refuses them without asking.
- Picture in Picture is WebKit's own player, from the menu, ⌥⌘P, and as a tab playing a video is left.
  Protected media plays through FairPlay, with WebKit's own defaults.
- A link another app opens while Bark is the default browser, and a web page on disk opened with Bark,
  arrive as Apple events and open in a Little Arc (`Links` in
  [`Desktop.swift`](../apps/shell/native/macos/Desktop.swift)). Make Default Browser asks the system from
  an app bundle, and opens the settings from the bare executable.
- The app icon chosen in Settings shows in the Dock (`dock-icons`, rendered beside the bundle).
- The top bar takes its colour from the page's top strip, a snapshot of it (`captureTop`), and a
  Favorite's ring its colour from the site's icon, which ImageIO decodes (`pixels` in
  [`Desktop.swift`](../apps/shell/native/macos/Desktop.swift)).
- A page's renderer that crashes, or that WebKit ends for its memory, is said as `Engine.processesGone`
  (its reason from `_webView:webContentProcessDidTerminateWithReason:`), and the tab offers to reload.
- A mod's commands for the page's menu (`contextMenu` in its manifest) are added to WebKit's own menu,
  under Bark mods, where what they are for is under the pointer: a link, an image or a selection
  (`PageMenus` in [`PageEngine.swift`](../apps/shell/native/webkit/PageEngine.swift), `Session.setPageMenu`).
  WebKit's menu opens with no time to ask the shell, so each profile's items wait in the native process.
- A link that launches Bark reaches the shell from the app's launcher
  ([`launcher.swift`](../apps/shell/native/launcher.swift)): those it heard before the shell started in
  `BARK_LAUNCH_LINKS`, and any after down the shell's standard input, until the window's process takes
  over as Bark.
- A load that fails shows Bark's error page under Chromium's name for the failure
  ([`errors.ts`](../apps/shell/src/engine/webkit/errors.ts)). A stopped load shows nothing.

### Pages in Chromium

Bark builds Chromium into the native process through the [Chromium Embedded Framework](https://github.com/chromiumembedded/cef)
(CEF 158, by the [`cef`](https://crates.io/crates/cef) crate). The first build downloads it into
`apps/shell/dist/rune/cef` (about 150 MB, 500 MB unpacked), and [the build](../apps/shell/scripts/rune.ts)
puts the framework in `dist/rune/Frameworks`, as an app bundle has it. Chromium is the Rune crate's default
feature, and `.cargo/config.toml` keeps every Cargo run's download in that one folder, which CI caches.
`BARK_CHROMIUM=0` builds WebKit alone (`--no-default-features`), and its smoke run checks WebKit alone.

Chromium is an engine as WebKit is ([Add an engine](#add-an-engine)), in pieces of its own:

- [`BarkChromium`](../apps/shell/native/chromium/Pages.swift), a Swift module, is its `PageHost`:
  each page is a container view that the desktop stacks, rounds, hides and focuses as it does a
  `WKWebView`, with Chromium's own view filling it. `HybridPages` puts it beside `WebKitPages`
  ([`Compose.swift`](../apps/shell/native/macos/Compose.swift), in a build with Chromium) and sends a
  command to Chromium when it says `"engine": "chromium"`, and to WebKit otherwise. Rune's `isPage`
  covers the container, which is an accessibility element of role group, so a reader stops at it.
- [`bark-chromium`](../apps/shell/native/chromium/src/lib.rs), a Rust crate, holds CEF. The Rune binary
  links it behind its `chromium` feature and calls only `child` (Chromium's helper processes run from the
  same executable, `--type=…`), `install` once the window is up, and `shutdown` through `rune::fast_exit`.
  It reaches the window only through the `@_cdecl` functions of `BarkChromium`, and Rune has no access to
  its commands. `NSApp` is given `CefAppProtocol`'s methods at runtime, since the class is winit's.
- The icon fetcher and the check of what the app says it uses a permission for are in `BarkHost`
  ([`Icons.swift`](../apps/shell/native/macos/Icons.swift)), so each engine's module uses them without
  importing the other.
- The [Chromium adapter](../apps/shell/src/engine/chromium/engine.ts) is its `NativeEngine` and
  `EngineHooks`. The [macOS entry point](../apps/shell/src/macos/main.ts) picks Chromium when the
  framework is beside the executable, unless `BARK_ENGINE=webkit`.

The browser does not know which engine a page is in. The host (windows, UI, desktop) is one, and each
engine is an engine layer over its own page line ([`platform.ts`](../apps/shell/src/engine/portable/platform.ts)):
WebKit's is `portableEngine` over the host's page line, and Chromium's `besideEngine` over a line of its
own, whose page ids count the other way (`PortableViews.beside`). [`hybrid.ts`](../apps/shell/src/engine/hybrid.ts)
names them `ChromiumEngine` and `WebKitEngine` and composes the two (`chromiumBesideWebKit`). Chromium is
the browser's `Engine`, and WebKit the other engine of `EngineTrial`, so each site opens in the engine its
rule names ([`site-engines.ts`](../apps/shell/src/site-engines.ts)). Streaming sites whose DRM plays at full
quality only through FairPlay open in WebKit. Moving a site to the other engine moves its tab with it, and
carries the site's cookies along. What concerns a profile's data (clearing it, its certificates, a mod's
page menu) reaches both, and a site's zoom is the profile's in either: both engines' sessions of a
profile share one map of sizes (`SiteZoomStore`), which goes once the last of them closes.

`chromiumBeside` (in `hybrid.ts`) gives the roles: WebKit's pages on the host's line, Chromium's on the
tagged line beside it with the folder its data is in, and the engine composed of both; `nativeLayers`
puts that engine and the host's lines under the browser. The Rune host and the tests use both. The tests
run them over memory engines on one native line (`memoryNative`), so commands, answers, tags, serials and
downloads cross it as JSON lines, as the native process's do
([`test-browser.ts`](../apps/shell/src/engine/portable/test-browser.ts), `trial: "Hybrid"`).

Both engines share the native process's one line ([`native.ts`](../apps/shell/src/engine/portable/native.ts)):

- Every command and request on Chromium's line says `"engine": "chromium"` and the folder its data is in
  (`root`); every line Chromium sends back says `"engine": "chromium"`. A line without it is WebKit's or
  the host's, and a line that names Chromium never speaks for a window or the UI.
- Requests are answered under their serial from one table, and an answer counts only from a line of the
  engine that was asked, so no answer can settle the other engine's request.
- Chromium's page ids count down from -1 so that the host's `stack` has one id for each page, WebKit's
  or Chromium's. Nothing is routed by an id's sign. A download's id is CEF's own (`item.id()`), and one
  Chromium refuses counts from 2³¹. Questions are numbered by each engine, each answered on the line that
  asked it, and an answer counts only if it names the page that asked (`answerPage` in WebKit too).
- The desktop gives a command that names an engine to the page host before it looks at anything else
  about it (`command` in [`AppHost.swift`](../apps/shell/native/macos/AppHost.swift)), and `HybridPages`
  routes it by the tag alone.

Natively, CEF runs in Rune's run loop with an external message pump.

- Each profile has its own request context: on disk under `Chromium/<store>` in the profile folder for
  a persistent profile, and in memory for a private one.
- Back and Forward are Chromium's, and each commit and move within a document says how it stepped along
  them, as WebKit's do.
- A script's value, an isolated world and a picture of the page go through the DevTools protocol, which
  the browser process speaks without code of Bark's in the renderer. Each message's answer is waited for
  by the browser it went to; when that browser's agent detaches, what it owed is taken at once and failed,
  so an agent that replaces it keeps its own answers. An isolated world is kept only for the document it
  was made in.
- Titles, Find, zoom, muting, printing, Developer Tools, crashes and links opened in a new tab reach the
  shell. A popup, and a plain link pressed with ⌘ (a tab behind), ⇧⌘ (a tab in front), ⇧ (a window) or the
  middle button (`OnOpenURLFromTab`), opens where it was asked, and the page stays where it is.
  `view-source:` pages are Chromium's own.
- A page's `alert`, `confirm`, `prompt` and the question before it leaves are sheets over its window, one
  at a time and only while the page shows (`PageDialogs`, in `BarkHost`'s
  [`Dialogs.swift`](../apps/shell/native/macos/Dialogs.swift), which WebKit's pages use too). A smoke run
  answers each with its first button. A page's icon is found as a WebKit page's is: the page says where its icons may be, and Swift
  fetches the first that is a picture (`fetchIcon`), SVG too. A search in a window that is not key is
  stepped to its first match, which Chromium otherwise leaves unmarked. A session's cookies are read and
  set for carrying a sign-in between engines.
- Downloads, signing in to a server, untrusted certificates, links for other apps, and the camera,
  microphone and location are asked of the shell as a WebKit page asks them
  ([`questions.ts`](../apps/shell/src/engine/portable/questions.ts),
  [`downloads.ts`](../apps/shell/src/engine/portable/downloads.ts)). Each engine has its own downloads
  and questions, so nothing is answered twice. A download cancelled before Chromium was told where it
  goes ends at once; one cancelled once placed is cancelled as soon as Chromium gives what cancels it. A download the shell starts goes to Chromium while the
  session has a Chromium page open, and to WebKit otherwise. What else a site asks of Chromium
  (notifications, the clipboard, MIDI, the screen) is refused. Chromium's own sign-in prompt is off
  (`disable-chrome-login-prompt`), since CEF asks the shell only without it.
- Clearing a site's data or the cache goes through the DevTools protocol of a browser of the profile,
  which clears it for the whole profile: an open page, or, with none open, a sweeper made for it in no
  window and closed once it is done. Clearing the profile's data clears each origin the profile knows,
  and removes the profile's folder whole when Chromium has not opened it in this process. Clearing the
  cache is apart, and leaves the data. A site's cookies are found, then each deleted on its own, and the
  clearing goes on once Chromium has said every deletion is done.
- Chromium's calls to Google are switched off where a switch does it: background networking, component
  updates, sync, translation, optimization hints, Media Router, and autofill's server.

What Chromium pages do not do yet, and what the next stages bring, is in
[Chromium in Rune](rune-chromium.md).

Bark combines the page capabilities with those of the desktop and UI. The same list controls
the palette, shortcuts and settings. WebKit supplies a page inspector and an
[automation driver](../apps/shell/src/engine/webkit/devtools.ts). Rune has no UI inspector.
An engine without a driver disables agent control. WebKit does not offer site notifications
through this adapter. The installed app uses the [macOS updater](../apps/shell/src/macos/Updater.ts).

The window's opacity (Settings ▸ Appearance) is `Live`. Rune's window is always made clear, and the
window draws its theme as a wash at the chosen opacity (`windowOpacity` on the `app` part,
[`main.rs`](../apps/ui/native/rune/src/main.rs)), with a veil of the scheme's paper behind the
sidebar's text. Below solid, [`AppHost.swift`](../apps/shell/native/macos/AppHost.swift) puts the sidebar
material (`NSVisualEffectView`, behind window) under Rune's Metal layer, so the desktop shows through
blurred. Pages, the intro and onboarding stay opaque.

WebKit has no public API for the following, which are done by names it keeps to itself. Each is asked
for with `responds(to:)` first, so a system update that drops one costs the feature and not a crash:

| Private name                                                     | Used for                                                                           | Without it                                                                                           |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `_setPageMuted:`, `_mediaMutedState`                             | Muting a tab                                                                       | The page plays whatever the tab says                                                                 |
| `_isPlayingAudio` (observed)                                     | The tab's sound indicator                                                          | A playing tab reads as silent                                                                        |
| `_setDrawsBackground:` (as `drawsBackground`)                    | Showing Bark's backdrop under a page that has painted nothing                      | The page is white until it paints                                                                    |
| `_webView:contextMenuDidCreateDownload:`                         | "Download Linked File" in WebKit's menu                                            | That download has nowhere to go and is dropped                                                       |
| `_isUserInitiated` (on a navigation action)                      | Telling a person's ⌘-click, or an embedded page's app link, from the page's script | A script's ⌘-click opens a tab (a few a second at most), and an embedded page may ask to open an app |
| `_inspector` (`show`), `_setDeveloperExtrasEnabled:`             | Developer Tools, and "Inspect Element" in the page's menu                          | Bark says to inspect the page from Safari's Develop menu                                             |
| `_setAllowsPictureInPictureMediaPlayback:`                       | Picture in Picture                                                                 | The video stays in its page                                                                          |
| `_webProcessIdentifier`                                          | The process a page draws in, to weigh its memory for Memory Saver                  | Memory Saver takes each page to hold 80 MiB                                                          |
| `_webView:webContentProcessDidTerminateWithReason:`              | Why a page's process went (its memory, its processor, a crash)                     | Every page's process that went reads as a crash                                                      |
| `_webView:requestGeolocationPermissionForFrame:decisionHandler:` | Asking about the location before macOS 27, which has a public delegate for it      | A page is refused the location                                                                       |

The page menu also finds WebKit's "Open Link in New Window" items by their identifiers
(`WKMenuItemIdentifier…`). If those change, the menu stays WebKit's own.

### Checking Rune

Run these from the repository root after installing dependencies. The default suite needs no native
build, window or network. A file filter selects a group and `-t` matches test names.

```sh
bun run test:play
bun run test:play Preferences -t "custom search"
bun run test:rune
bun run test:rune rune/Flows
bun run test:rune Flows -t "switches profiles"
bun run test:rune Styles -t "start page"
```

Start with [Effect UI Play](../CONTRIBUTING.md#testing-browser-interactions) for interactions.
`test:rune` includes the Play suite and all other tests under `apps/ui/src`. Use the Rune
fixtures when you need the renderer's input handling, patches or native screenshots.

For a single layout or overlay, seed [documentFixture](../apps/ui/src/rune/fixture.ts) with the
state you want. For a user flow, add a `*.test.ts` file under `apps/ui/src/rune`. Each
[runeFlow](../apps/ui/src/rune/flow.ts) gets a temporary profile, Bark's browser, a memory page
engine and the Rune shell and overlay. Commands and state updates cross the portable IPC boundary.
The memory engine simulates navigation and does not execute page JavaScript. Onboarding is skipped
unless you pass `{ firstRun: true }`. Use `{ pins: 2 }` to start with two pinned tabs.

```ts
import { expect, it } from "vitest"
import { runeFlow } from "./flow.ts"
import { waitFor } from "./wait-for.ts"

it("applies Graphite from the theme editor", () =>
	runeFlow(async ({ action, click, browser, control, capture }) => {
		action("EditTheme")
		await click("Graphite")
		await waitFor(() => expect(browser.state().themeId).toBe("graphite"))
		await control("Edit Theme: Graphite")
		capture("graphite")
	}))
```

Use `click`, `fill` and `press` for overlay controls and `clickShell` for sidebar labels. For lower-level
input and assertions, inspect `shell.nodes` and `overlay.nodes`, then use `shell.input` or
`overlay.doc.input`. Wait for a rendered change before taking a capture. See
[Flows.test.ts](../apps/ui/src/rune/Flows.test.ts) for profile, theme and navigation examples.

On macOS, build the renderer once and rebuild after native changes. Set `BARK_RUNE_CAPTURE` to an
absolute directory to write a PNG and a Rune layout tree for each surface at each named capture.
Use a distinct name per checkpoint. Captures are opt-in and do not include WebKit page pixels.

```sh
bun run dev:rune --build-only
BARK_RUNE_CAPTURE=/tmp/bark-theme bun run test:rune Flows -t "switches presets"
bun apps/ui/src/rune/gestures.ts
```

The gesture replay runs native layout and hit testing offscreen. The default tests send events to
Rune controls by ID. They do not measure display timing or verify macOS event delivery.

#### Native integration

- `bun run test:rune:native` needs a visible window for AppKit mouse delivery. The test switches tabs,
  checks toast animation keys and interruption, opens the palette and popovers, edits grain and theme,
  and exercises Little Arc, Peek and a script-opened window against a local site. It also replays
  [native input](../apps/ui/src/rune/gestures.ts) for drag and drop, resizing, menus and swipes.
  It checks tab cycling, Find, sidebar reversal, favicon delivery, a download from the page and one
  the shell starts ([`trial/downloads.ts`](../apps/shell/src/engine/trial/downloads.ts)), and a Japanese
  input composition.
  Focus exercises all six mod surfaces. [Weather](../apps/ui/src/rune/widgets.play.ts) checks toggle
  state across feed updates, stale clicks and malformed widget isolation. Rust tests sample drawn
  rectangles and opacity at 144 Hz, including reversals and Reduce Motion.
- `BARK_RUNE_INPUT=offscreen bun run test:rune:native` replays pointer input against a copy of the current
  Rune tree when macOS suspends drawing of a covered window. It still runs the AppKit and WebKit
  surfaces. This misses AppKit's routing of the mouse to Metal.
- `bun run dev --smoke` checks each engine on a profile and check site of its own
  ([`trial/launcher.ts`](../apps/shell/src/engine/trial/launcher.ts)): Chromium, with WebKit beside it,
  and WebKit alone. Offscreen the two run at once; on screen they take turns, since a press goes to the
  window in front. Each line says which engine it is of (`[chromium]`, `[webkit]`).
  `BARK_SMOKE_ENGINES=webkit` or `=chromium` runs one. A popup's opener, Find selecting its match and a
  page's sound are checked in WebKit alone (see [Chromium in Rune](rune-chromium.md)); clearing a search
  is checked in Chromium by a search for the same words starting again where the first did. A page's
  dialogs are checked offscreen too, since a hidden window takes a sheet. A press on a page
  (`testClick`) names the engine of the page pressed. On screen, a run that is stopped or times out ends
  the trial, failed, without starting the next engine's.
- `BARK_RUNE_MOTION_RUNS=4 bun run dev --smoke` alternates keyboard skips and full playback
  on a temporary profile, with a pointer skip during each onboarding replay. It also measures
  the overlay, popovers, Little Arc and mod surfaces. The report separates
  frame submission time, time spent acquiring a Metal drawable and actual presentation intervals.
  A long interval exceeds 1.5 refresh periods while animating. Check the presented count as well.
  A hidden or replaced surface may have submissions with no presentation timestamp. Core Animation
  handles the replay fade, eye reveal, palette dismissal and toasts independently of Rune.
- `bun run bench:rune --offscreen` runs the [benchmark](../apps/ui/src/rune/bench.ts) at 144 Hz
  with a 2880 × 1800 render target. It times 100 shared state changes through both Focus helpers
  up to the two UI patches. It then scrolls through 1,000 synthetic tabs with Focus mounted in the
  sidebar and toolbar and replays pointer motion
  over the theme editor and Little Arc. These runs use fixed trees and exclude the state round trip.
  The final run changes selection, width and grain together for 360 submissions. Watch the 6.94 ms budget, intervals longer
  than 1.5 periods and revisions missing from the next submission. Coalescing skips an intermediate
  state. The offscreen clock measures CPU work and submission timing, excluding display presentation.
- `bun run bench:rune` adds a visible window at the display's refresh rate. After ten warmups per
  workload it measures 100 selections, 60 resizes and 50 grain edits. The acknowledgment includes
  both pipe crossings and the wait for Rune to submit a frame. It excludes browser state production,
  website rendering, physical input and scanout.

## USB security keys and passkeys

WebKit pages get a USB security key prompt for registration and sign-in on top-level HTTPS pages. Choose **Use USB Security Key**, then follow the prompts to insert the key, enter its PIN
if requested and touch it. **Other Options** continues with the engine's own provider when the site
allows one. Platform-only requests, conditional autofill, iframes and unsupported extensions go
straight to the engine. This helper supports USB, including passkeys stored on a FIDO2 key. NFC and
synced password managers depend on WebKit.

[The helper](../apps/shell/native/security-key/src/main.rs) uses Mozilla's `authenticator` crate.
It checks the relying party against the engine's origin and the public suffix list, constructs the
client data, and collects the PIN in a native secure field. The PIN stays in the helper. Install Rust
with Cargo to build it. The release build includes `bark-security-key` beside
`main.js`. Without the helper, WebKit handles WebAuthn itself.

To connect another engine, install [the page script](../apps/shell/src/engine/webauthn/page.ts) at
document start when `securityKeysAvailable` is true. Give each tab its own
[securityKeys()](../apps/shell/src/engine/webauthn/host.ts). Forward the script's string to
`request(origin, message)` and return its reply only to that document. Obtain the origin from the
engine's trusted frame metadata. Only accept foreground main frames with valid HTTPS certificates.
An empty message aborts a pending request. Call `cancel()` on navigation, renderer loss and disposal.
The WebKit adapter uses a separate reply channel and never exposes the UI bridge.

Run `cargo test --locked --manifest-path apps/shell/native/security-key/Cargo.toml --target-dir apps/shell/dist/keys`
on macOS for the native checks. To check a physical key, use a test account with a backup sign-in
method. Register a USB key, sign out and sign back in with the same key. Also cancel the PIN prompt and
retry.

## Test a host

- `bun run check:engine` checks layer imports, including type-only dependencies and re-exports,
  and builds the sidebar store without a host. CI runs it on Linux.
- `bun run test:once` checks delayed creation, failed creation, closure, crashes, history restoration,
  UI message isolation and private profile retirement without a native app.
- `bun run test:rune:native` runs the Rune smoke test, the native input replays and the Rust tests (see
  [Checking Rune](#checking-rune)).

## Add a host

Start with [the contracts](../packages/engine/src/Engine.ts) and
[the shared runtime](../apps/shell/src/runtime.ts). A development entry point supplies four services.

- `Engine` owns profile sessions, web pages, capabilities and optional automation. Map Bark's profile
  IDs to native storage inside the adapter. Release session handlers and preloads when its scope ends.
- `UiHost` loads Bark's built UI and handles its messages. Assign each document its role
  (`main`, `overlay`, `little` or `mod`). Keep the bridge away from ordinary pages and subframes.
- `WindowHost` owns native windows, view stacking, focus and layout.
- [`Desktop`](../packages/engine/src/Desktop.ts) supplies platform services such as paths and dialogs.

Compose them with `developmentBrowser(url).pipe(Layer.provideMerge(platform))`, as
[the macOS host](../apps/shell/src/macos/Rune.ts) does. Supply updates and incoming links at launch.

The portable host takes separate `PageTransport` and `ChromeTransport` services.
The first carries page and session commands. The second carries UI, window and desktop commands.
On macOS they share a process. UI messages and requests for profile resources stay in process
and go only to chrome subscribers. The [isolation test](../apps/shell/src/engine/portable/views.test.ts)
uses two independent transports and creates the overlay before the main UI.

To add a desktop, supply its window and desktop
services and report capabilities independently of the platform name. Test each combination with
[the browser contracts](../apps/shell/src/engine/portable/platform.test.ts) and run native smoke
tests on the target system.

For an asynchronous host, see [the portable adapter](../apps/shell/src/engine/portable/platform.ts)
and its [in-memory transport](../apps/shell/src/engine/portable/memory.ts). Allocate a view ID immediately,
acknowledge it with `Ready` or `Failed`, and deliver events in order. The adapter buffers commands
until readiness and discards queued work on close.

### Add an engine

Use [WebKit](../apps/shell/src/engine/webkit/) as a working example, and
[Chromium](#pages-in-chromium) for an engine beside another on one line. Keep the existing browser, UI and
desktop services.

1. **Connect the pages.** For the native process, implement [`NativeEngine`](../apps/shell/src/engine/portable/native.ts)
   in a new adapter folder. Declare the supported page features and whether the engine keeps hidden
   pages alive. The [process adapter](../apps/shell/src/engine/portable/process.ts) owns the child
   process, matches requests to replies and reports its exit. An engine with a separate process or
   protocol can instead implement [`PageTransportDefinition`](../apps/shell/src/engine/portable/transport.ts)
   directly. Deliver events in order.
2. **Describe the engine.** Provide [`EngineHooks`](../apps/shell/src/engine/portable/platform.ts)
   for profile storage IDs, runtime versions, extensions, Widevine and process reports.
   Omit unsupported hooks. See [WebKit’s hooks](../apps/shell/src/engine/webkit/engine.ts).
3. **Connect the window.** On macOS, implement [`PageHost`](../apps/shell/native/macos/Host.swift)
   in a separate Swift module, as [`WebKitPages`](../apps/shell/native/webkit/Pages.swift) does.
   [The macOS host](../apps/shell/native/macos/AppHost.swift) stacks the supplied views alongside its UI.
   Register the module in the [native build](../apps/shell/native/macos/build.sh) and select the
   provider in [Compose.swift](../apps/shell/native/macos/Compose.swift).
4. **Wire the services together.** Select the adapter in the [macOS entry point](../apps/shell/src/macos/main.ts).
   The [host](../apps/shell/src/macos/Rune.ts) supplies `PageTransport`, `ChromeTransport` and
   `PortableHost` (profile folder, persistence and view ID step) to `portableLayers(hooks, desktop)`.
   For hosts that use a single trusted transport for both pages and chrome, `portablePlatform`
   combines them with `oneLine`. A host on a native process's line uses `nativeLayers`. An engine beside
   the host's on the same native line is a `TaggedEngine`: `nativeTransport` gives it a line of its own
   (`beside`), and `besideEngine` an engine layer over it, composed with the first (`chromiumBeside` in
   `engine/hybrid.ts`), the same in the host and in its tests (`memoryNative`).

## Tab lifecycle

The shell [plans background work](../apps/shell/src/tab-lifecycle.ts) across all profiles once a minute.
`Desktop.memory` supplies physical and available bytes (on Rune, the Mac's memory less what Activity
Monitor counts as used, sampled at most every ten seconds in [`Desktop.swift`](../apps/shell/native/macos/Desktop.swift)). A host without readings gets the 8 GiB policy
with no pressure adjustment. With Memory Saver at Balanced, the normal target is about 1.5 live pages
per GiB, with a minimum of six and a maximum of 48. Protected pages count toward the target. Recently
viewed pages get five minutes of grace. Even within budget, unused pages sleep after 30, 60 or 120
minutes depending on RAM. Maximum halves the target (at least four), sleeps unused pages after 30
minutes with two minutes of grace, and handles four pages per pass. Off sets no target and no delay.
When available memory falls, in every mode, the planner shortens those delays and raises the limit
from two pages per pass to four or six.

Pages are put to sleep in the order Firefox's tab unloader uses (`sleepOrder`): each page's rank by
how long ago it was shown is added to its rank by memory, and the lowest total goes first.
`Page.processId` and `Desktop.processMemory` give a page's memory, an even share of its renderer's
working set when pages share one (on Rune, the footprint of the WebKit process the page draws in). A host that cannot measure a page is taken to hold 80 MiB, as Chrome
assumes.

`Page.isInUse` reports additional activity the host can observe. Hosts may provide `Page.freezing` if
they can safely suspend a background page in place and resume it synchronously. A frozen page still
counts toward the live budget. Sleeping releases the page and keeps its history, independent of the
profile's Archive deadline.
