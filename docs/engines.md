# The Rune host

Bark is a macOS app: Rune draws its shell with Metal, and Chromium and WebKit draw the pages. The in-memory host runs
the same browser logic in tests. Both use the same service contracts, so a host can be tested without
changing tab or profile logic.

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

Normal launches store settings and tabs in `~/Library/Application Support/Bark Rune` or
`BARK_PROFILE_DIR`. One process at a time can open that directory. On macOS 14 and later each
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

The [AppKit adapter](../apps/ui/native/rune/Window.swift) stacks website views with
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
  configuration for [sized popup windows](../apps/ui/native/rune/Popups.swift) so the page can maintain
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
declares none, with a request that carries no cookies ([`PageEngine.swift`](../apps/ui/native/rune/PageEngine.swift)).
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
gets its cookies. Dragging a download out of the bucket and the Dock icon's progress bar are not there
yet.

The AppKit key monitor reads the [action registry](../packages/protocol/src/actions.ts) for menu
shortcuts. ⌥⌘N creates a folder. Embedded editors send marked text and selections through Rune's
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

### Pages in Chromium

Bark builds Chromium into the native process through the [Chromium Embedded Framework](https://github.com/chromiumembedded/cef)
(CEF 158, by the [`cef`](https://crates.io/crates/cef) crate). The first build downloads it into
`apps/shell/dist/rune/cef` (about 150 MB, 500 MB unpacked), and [the build](../apps/shell/scripts/rune.ts)
puts the framework in `dist/rune/Frameworks`, as an app bundle has it. Chromium is the crate's default
feature, and `.cargo/config.toml` keeps every Cargo run's download in that one folder, which CI caches.
`BARK_CHROMIUM=0` builds WebKit alone (`--no-default-features`), and its smoke run checks WebKit alone.

The browser does not know which engine a page is in. The platform is cut in layers
([`platform.ts`](../apps/shell/src/engine/portable/platform.ts)):

- `portableHost` is the window, the UI, the desktop, page ids and site zoom, and it alone quits the
  native process.
- `portableEngine` is one engine's pages, downloads, questions and sessions over one transport: an
  `Engine` and nothing else.
- [`hybridEngine`](../apps/shell/src/engine/chromium/hybrid.ts) combines two of them, the
  `ChromiumEngine` and `WebKitEngine` services (`chromiumFrom` and `webKitFrom` make each from an
  `Engine` layer). Chromium is the browser's `Engine`, and WebKit is the other engine of `EngineTrial`,
  so each site opens in the engine its rule names
  ([`site-engines.ts`](../apps/shell/src/engine/site-engines.ts)).

Chromium is the default. Streaming sites whose DRM plays at full quality only through FairPlay open in
WebKit. Moving a site to the other engine moves its tab with it, and carries the site's cookies along.
`BARK_ENGINE=webkit` runs WebKit alone. The tests build the same layers over memory engines
([`test-browser.ts`](../apps/shell/src/engine/portable/test-browser.ts)).

Both engines live in the one native process, over one pipe, and each has a channel of it
([`bridge.ts`](../apps/shell/src/engine/webkit/bridge.ts)):

- Every command on Chromium's channel says `"engine": "chromium"` and the profile folder's `root`;
  every line Chromium sends back says `"engine": "chromium"`. A line without it is WebKit's or the
  host's. Swift routes by that field alone.
- A request on either channel is answered under its serial from one table, so no answer can settle the
  other engine's request.
- Chromium's page ids count down from -1 so that the host's `stack` has one id for each page, WebKit's
  or Chromium's. Nothing is routed by an id's sign. A download's id is CEF's own, and questions are
  numbered by each engine, each answered on the channel that asked it.

Natively ([`chromium.rs`](../apps/ui/native/rune/src/chromium.rs), [`Chromium.swift`](../apps/ui/native/rune/Chromium.swift)),
a Chromium page is a windowed CEF browser whose `NSView` fills a container that AppKit stacks, rounds,
hides and focuses as it does a `WKWebView`. Input goes to it as it does to any AppKit view. CEF runs in
Rune's run loop with an external message pump. The same executable runs Chromium's helper processes
(`--type=…`). `NSApp` is given `CefAppProtocol`'s methods at runtime, since the class is winit's.

- Each profile has its own request context: on disk under `Chromium/<store>` in the profile folder for
  a persistent profile, and in memory for a private one.
- Back and Forward are Chromium's, and each commit and move within a document says how it stepped along
  them, as WebKit's do.
- A script's value, an isolated world and a picture of the page go through the DevTools protocol, which
  the browser process speaks without code of Bark's in the renderer.
- Titles, Find, zoom, muting, printing, Developer Tools, crashes and links opened in a new tab reach the
  shell. A page's icon is found as a WebKit page's is: the page says where its icons may be, and Swift
  fetches the first that is a picture (`fetchIcon` in `PageEngine.swift`), SVG too. A search in a window
  that is not key is stepped to its first match, which Chromium otherwise leaves unmarked. A session's cookies are read and set for carrying a sign-in between engines.
- Downloads, signing in to a server, untrusted certificates, links for other apps, and the camera,
  microphone and location are asked of the shell as a WebKit page asks them
  ([`questions.ts`](../apps/shell/src/engine/portable/questions.ts),
  [`downloads.ts`](../apps/shell/src/engine/portable/downloads.ts)). Each engine has its own downloads
  and questions, so nothing is answered twice. A download the shell starts goes to Chromium while the
  session has a Chromium page open, and to WebKit otherwise. What else a site asks of Chromium (notifications, the
  clipboard, MIDI, the screen) is refused. Chromium's own sign-in prompt is off
  (`disable-chrome-login-prompt`), since CEF asks the shell only without it.
- Clearing a site's data or the cache goes through the DevTools protocol of an open page of the
  profile, which clears it for the whole profile.
- Chromium's calls to Google are switched off where a switch does it: background networking, component
  updates, sync, translation, optimization hints, Media Router, and autofill's server.

What Chromium pages do not do yet, and what the next stages bring, is in
[Chromium in Rune](rune-chromium.md).

### Pages in WebKit

A page's Back and Forward list is WebKit's. A swipe, the page's own `history.back()` and a page restored
from WebKit's cache move along it without the shell asking, and `pushState`, `replaceState` and a
fragment change it with no word to the navigation delegate. The [native side](../apps/shell/native/webkit.swift)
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
  shown as numbered lines (`SourcePages` in [`PageEngine.swift`](../apps/ui/native/rune/PageEngine.swift)).
  Only the shell can send a page there.
- Camera, microphone and location are asked of the site's settings, or its tab's prompt, as on Chromium
  ([`questions.ts`](../apps/shell/src/engine/portable/questions.ts)). macOS gives them only to an app
  whose bundle says why it uses them, so the bare executable refuses them without asking.
- Picture in Picture is WebKit's own player, from the menu, ⌥⌘P, and as a tab playing a video is left.
  Protected media plays through FairPlay, with WebKit's own defaults.
- A link another app opens while Bark is the default browser, and a web page on disk opened with Bark,
  arrive as Apple events and open in a Little Arc (`Links` in
  [`Desktop.swift`](../apps/ui/native/rune/Desktop.swift)). Make Default Browser asks the system from
  an app bundle, and opens the settings from the bare executable.
- The app icon chosen in Settings shows in the Dock (`dock-icons`, rendered beside the bundle).
- A load that fails shows Bark's error page under Chromium's name for the failure
  ([`errors.ts`](../apps/shell/src/engine/webkit/errors.ts)). A stopped load shows nothing.

What this engine does not do is named in `PORTABLE_LIMITS`, less what the host's pages do
(`Transport.features`; [`platform.ts`](../apps/shell/src/engine/portable/platform.ts)), and `HOST_LIMITS`
([`main.ts`](../apps/ui/src/rune/main.ts)), and the UI draws no control for it:

| Missing            | Why                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------- |
| `WebNotifications` | WebKit gives an app's view no way to show a page's notifications, so the site has no row. |
| `AgentControl`     | Agents drive a tab through the DevTools protocol, which a WebKit page does not speak.     |
| `Updates`          | There is no signed app bundle to replace.                                                 |

The window's opacity is not offered either (`translucency` is `Unsupported`): Rune's window is made
opaque before the browser has read the setting, and Rune draws the backdrop solid.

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
| `_webView:requestGeolocationPermissionForFrame:decisionHandler:` | Asking about the location before macOS 27, which has a public delegate for it      | A page is refused the location                                                                       |

The page menu also finds WebKit's "Open Link in New Window" items by their identifiers
(`WKMenuItemIdentifier…`). If those change, the menu stays WebKit's own.

### Checking Rune

- The smoke run (`bun run dev --smoke`) checks each engine on a profile and check site of its own:
  Chromium, with WebKit beside it, and WebKit alone. Offscreen the two run at once; on screen they take
  turns, since a press goes to the window in front. Each line says which engine it is of.
  `BARK_SMOKE_ENGINES=webkit` or `=chromium` runs one. A popup's opener is checked in WebKit alone
  (see [Chromium in Rune](rune-chromium.md)).
- `bun run test:rune` needs a visible window for AppKit mouse delivery. The test switches tabs,
  checks toast animation keys and interruption, opens the palette and popovers, edits grain and theme,
  and exercises Little Arc, Peek and a script-opened window against a local site. It also replays
  [native input](../apps/ui/src/rune/gestures.ts) for drag and drop, resizing, menus and swipes.
  It checks tab cycling, Find, sidebar reversal, favicon delivery, a download from the page and one
  the shell starts ([`trial/downloads.ts`](../apps/shell/src/engine/trial/downloads.ts)), and a Japanese
  input composition.
  Focus exercises all six mod surfaces. [Weather](../apps/ui/src/rune/widgets.play.ts) checks toggle
  state across feed updates, stale clicks and malformed widget isolation. Rust tests sample drawn
  rectangles and opacity at 144 Hz, including reversals and Reduce Motion.
- `BARK_RUNE_INPUT=offscreen bun run test:rune` replays pointer input against a copy of the current
  Rune tree when macOS suspends drawing of a covered window. It still runs the AppKit and WebKit
  surfaces. This misses AppKit's routing of the mouse to Metal.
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
with Cargo to build it. The Rune build does not build it yet, so without `bark-security-key` beside
`main.js` WebKit's normal WebAuthn behavior applies.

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

- `bun run check:engine` checks that the sidebar store builds without a host. CI runs it on Linux.
- `bun run test:once` checks delayed creation, failed creation, closure, crashes, history restoration,
  UI message isolation and private profile retirement without a native app.
- `bun run test:rune` runs the Rune smoke test, the native input replays and the Rust tests (see
  [Checking Rune](#checking-rune)).

## Add a host

Start with [the contracts](../packages/engine/src/Engine.ts) and
[the shared runtime](../apps/shell/src/runtime.ts). A development entry point supplies four services.

- `Engine` owns profile sessions, web pages, capabilities and optional automation. Map Bark's profile
  IDs to native storage inside the adapter. Release session handlers and preloads when its scope ends.
- `UiHost` loads Bark's built UI and handles its messages. Only the trusted main UI document receives
  the privileged bridge. Ordinary pages and subframes must never receive it.
- `WindowHost` owns native windows, view stacking, focus and layout.
- [`Desktop`](../packages/engine/src/Desktop.ts) supplies platform services such as paths and dialogs.

Compose them with `developmentBrowser(url).pipe(Layer.provideMerge(platform))`, as
[the Rune entry](../apps/ui/src/rune/main.ts) does. The development runtime supplies inactive updates and
external links.

For an asynchronous host, see [the portable adapter](../apps/shell/src/engine/portable/platform.ts)
and its [in-memory transport](../apps/shell/src/engine/portable/memory.ts). Allocate a view ID immediately,
acknowledge it with `Ready` or `Failed`, and deliver events in order. The adapter buffers commands
until readiness and discards queued work on close.

## Tab lifecycle

The shell [plans background work](../apps/shell/src/tab-lifecycle.ts) across all profiles once a minute.
`Desktop.memory` supplies physical and available bytes. A host without readings gets the 8 GiB policy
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
working set when pages share one. A host that cannot measure a page is taken to hold 80 MiB, as Chrome
assumes.

`Page.isInUse` reports additional activity the host can observe. Hosts may provide `Page.freezing` if
they can safely suspend a background page in place and resume it synchronously. A frozen page still
counts toward the live budget. Sleeping releases the page and keeps its history, independent of the
profile's Archive deadline.
