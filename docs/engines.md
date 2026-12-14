# Swapping browser engines

Rune is the default macOS workspace host. Releases and other platforms use Electron.
The in-memory host runs the same browser logic in tests.
All hosts use the same service contracts so a new host can be tested without changing tab or profile logic.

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
`bun run dev:electron` starts the web renderer explicitly.

[Rune](https://github.com/anomalyco/rune) draws the primary shell with Metal. The [mount](../apps/ui/src/rune/Shell.ts)
runs the same Effect UI [App](../apps/ui/src/App.ts) as the web renderer. Its [host](../apps/ui/src/rune/Host.ts)
uses the HTML vocabulary as a tree of named parts, keeps handlers in Node and sends only changed
elements and removed IDs to Rust. The host rejects inline CSS. Only the [web entry](../apps/ui/src/web/main.ts)
installs DOM mounts and web styles. The [Rune build](../apps/shell/scripts/rune.ts) rejects imports
of that renderer, browser mounts, WebGL helpers and stylesheets.

The [native styles](../apps/ui/src/rune/Styles.ts) use Bark's [style language](../packages/mod-ui/src/style.ts).
Add a recipe for a named part there. The shared resolver expands spacing and font tokens. The active theme supplies color roles.
The shell adds geometry for individual edges, window drag regions, hover and press feedback.
The [theme](../apps/ui/src/theme.ts) supplies ink, accent and backdrop colors to both hosts.
Both use the same [SVGs](../apps/ui/src/glyphs), embedded into the native binary at build time.
Rune has no stylesheet parser or dependency on the web stylesheet.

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
or Peek window. The Rune build skips Vite, the web UI and Electron.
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
timing of its CSS rule: springs are fitted to the web's curves, and an anchored panel opens about the
`pivot` its layout names. A patch lands at once unless it moves something that should travel, and the
decision is taken once per frame, so a still patch cannot stop a surface that opened in the same frame.
Tabs glide when their arrangement changes, which the app marks with the `tabs` view transition, and
folders fold in place. Profile panes follow horizontal wheel input and settle on release. Reduce Motion
keeps the fades and drops the travel. Progress, toggle and menu animations run in Rune without
per-frame JavaScript updates.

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
- Pages are inspectable: Safari's Develop menu lists them under Bark. Bark has no Developer Tools or
  View Source of its own on this engine, so both stay hidden.
- A load that fails shows Bark's error page under Chromium's name for the failure
  ([`errors.ts`](../apps/shell/src/engine/webkit/errors.ts)). A stopped load shows nothing.

What this engine does not do is named in `ENGINE_LIMITS` and `PORTABLE_LIMITS`
([`platform.ts`](../apps/shell/src/engine/portable/platform.ts)) and `HOST_LIMITS`
([`main.ts`](../apps/ui/src/rune/main.ts)), and the UI draws no control for it:

| Missing                  | Why                                                                                                                                                                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DevTools`, `ViewSource` | WebKit has no embeddable inspector or source view. Safari's Develop menu inspects the page.                                                                                                                                                                                                                         |
| `SitePermissions`        | Camera, microphone, location and notifications. WebKit refuses capture to an app with no usage descriptions, and the Rune build is a bare executable. Location has a public delegate only from macOS 27, and notifications have none. Opening another app is Bark's own question, so its row shows on every engine. |
| `PictureInPicture`       | Nothing reports a page's media to the shell yet, so there is no media card either.                                                                                                                                                                                                                                  |
| `AppIcon`                | The development executable has no Dock icon of its own.                                                                                                                                                                                                                                                             |
| `AgentControl`           | Agents drive a tab through the DevTools protocol, which a WebKit page does not speak.                                                                                                                                                                                                                               |
| `Updates`                | There is no signed app bundle to replace.                                                                                                                                                                                                                                                                           |

WebKit has no public API for five things, which are done by names it keeps to itself. Each is asked
for with `responds(to:)` first, so a system update that drops one costs the feature and not a crash:

| Private name                                  | Used for                                                                           | Without it                                                                                           |
| --------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `_setPageMuted:`, `_mediaMutedState`          | Muting a tab                                                                       | The page plays whatever the tab says                                                                 |
| `_isPlayingAudio` (observed)                  | The tab's sound indicator                                                          | A playing tab reads as silent                                                                        |
| `_setDrawsBackground:` (as `drawsBackground`) | Showing Bark's backdrop under a page that has painted nothing                      | The page is white until it paints                                                                    |
| `_webView:contextMenuDidCreateDownload:`      | "Download Linked File" in WebKit's menu                                            | That download has nowhere to go and is dropped                                                       |
| `_isUserInitiated` (on a navigation action)   | Telling a person's ⌘-click, or an embedded page's app link, from the page's script | A script's ⌘-click opens a tab (a few a second at most), and an embedded page may ask to open an app |

The page menu also finds WebKit's "Open Link in New Window" items by their identifiers
(`WKMenuItemIdentifier…`). If those change, the menu stays WebKit's own.

### Checking Rune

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

## Switch engines in one window on macOS

Beta builds on macOS 14 and later run Chromium and WebKit in one window. Sites open in Chromium. The
streaming services in `apps/shell/src/engine/site-engines.ts` open in WebKit, because they play in full
quality only through FairPlay. **Settings → General → Open this site in WebKit** moves the shown site
either way, along with its tab. The choice is kept in `site-engines.json` in the browser's folder. Set
`BARK_HYBRID=1` or `0` to turn this on or off in Electron builds, including `bun run dev:electron`.

WebKit keeps each persistent profile's website data on disk, in a store whose UUID comes from the
browser's folder and the profile (`storeIdOf`). Private profiles keep it in memory. Extensions run in
Chromium tabs only.

Chromium's cookies are the main copy (`engine/cookies.ts`). A tab that switches engine carries its
site's cookies, the host's and its parent domains', into the other engine before the page loads, and
replaces what that engine had. A tab that opens in WebKit first fills in the site's cookies WebKit
lacks, without replacing any, so a sign-in made in Chromium carries over and one made in WebKit stays.
Local storage and IndexedDB stay with each engine, and a sign-in that lives on another domain (Prime
Video's on amazon.com) carries only once that domain's page switches.

Run `bun run dev:hybrid` with Bun, Node (including its C headers) and the Xcode command line tools
to try it on a throwaway profile. The local engine check starts orange in Chromium. Press ⌘T and choose
**Open in WebKit** to turn it blue, then **Open in Chromium** to turn it orange again. Both actions
are also in **Settings → General**. You can start with another page using
`bun run dev:hybrid https://example.com/`. `bun run test:hybrid` runs the same window's smoke test.

The switch reloads the HTTP or HTTPS address in the same tab, including its query and fragment.
Save edits first. Form contents and playback position do not move between engines.

Electron runs for the lifetime of this window. It draws the sidebar and hosts Chromium pages
with Widevine support. The command bar and Settings use a transparent WKWebView above both engines.
Electron composites its own views together, so an Electron overlay would be hidden behind WebKit.
AppKit draws every WKWebView over Electron's views, whatever order Bark stacks them in, so each
WKWebView is cut away, and leaves clicks, where a Chromium view stacked above it is
(`src/engine/webkit/holes.ts`). A Chromium page in Peek shows through the overlay that draws its card, and
through a WebKit tab under it, so any view can be over any other.

## USB security keys and passkeys

On macOS, Chromium and WebKit share a USB security key prompt for registration and sign-in on top-level
HTTPS pages. Choose **Use USB Security Key**, then follow the prompts to insert the key, enter its PIN
if requested and touch it. **Other Options** continues with the engine's own provider when the site
allows one. Platform-only requests, conditional autofill, iframes and unsupported extensions go
straight to the engine. This helper supports USB, including passkeys stored on a FIDO2 key. NFC and
synced password managers depend on the engine.

[The helper](../apps/shell/native/security-key/src/main.rs) uses Mozilla's `authenticator` crate.
It checks the relying party against the engine's origin and the public suffix list, constructs the
client data, and collects the PIN in a native secure field. The PIN stays in the helper. Install Rust
with Cargo to build it. Development without Cargo uses the engine's normal WebAuthn behavior. Both Mac
packagers require the helper. Cross-building Intel on Apple Silicon needs `rustup target add x86_64-apple-darwin`.

To connect another engine, install [the page script](../apps/shell/src/engine/webauthn/page.ts) at
document start when `securityKeysAvailable` is true. Give each tab its own
[securityKeys()](../apps/shell/src/engine/webauthn/host.ts). Forward the script's string to
`request(origin, message)` and return its reply only to that document. Obtain the origin from the
engine's trusted frame metadata. Only accept foreground main frames with valid HTTPS certificates.
An empty message aborts a pending request. Call `cancel()` on navigation, renderer loss and disposal.
The WebKit adapter uses a separate reply channel and never exposes the UI bridge.

Run `cargo test --locked --manifest-path apps/shell/native/security-key/Cargo.toml --target-dir apps/shell/dist/keys`
on macOS for the native checks. `bun run test:electron` exercises the sandboxed preload with a simulated
response. To check a physical key, use a test account with a backup sign-in method. Register a USB key,
sign out and sign back in with the same key in each engine. Also cancel the PIN prompt and retry.

## Package a local preview

Run `bun run package:hybrid` on a Mac with the same prerequisites and npm. It builds **Bark Hybrid.app**
for the current architecture under `apps/shell/dist/preview/`, verifies the Electron fuses and local
signature, and runs the same-window smoke test. Keep the window visible for native clicks. The script
prints the app path after checking that the temporary Chromium profile disappeared on exit.

The preview uses a separate bundle ID (`dev.bark.hybrid`), a fresh temporary profile on every launch
and in-memory WebKit storage. It disables updates, extensions, telemetry and agent control. Anything
saved in this profile is disposable. The app is ad hoc signed for local testing only.

### Still to verify on beta

- `scripts/pack-mac.sh` builds the universal WebKit addon and signs it with the app. Check
  notarization, castLabs VMP signing and update installation on both Apple Silicon and Intel.
- Check licensed titles with real accounts, including sound, seeking and full-screen playback.
- WebKit tabs do not run extensions yet. With a WebKit tab shown, an extension's button acts on the
  last Chromium tab.
- WebKit tabs download into the same bucket as Chromium's (`portable/downloads.ts`). Check a download
  from a WebKit tab in the packaged app, where the addon is the host.
- The engine is chosen when a tab opens and when an address is typed. A link or redirect to a DRM site
  inside a Chromium tab stays in Chromium.
- Cookies are copied, not synced: a sign-out that only deletes cookies in one engine can come back from
  the other when a WebKit tab fills in what it lacks.
- Deleting a profile clears its WebKit data, but leaves the empty store's folder.

## Start without Electron on macOS

Run `bun run dev:webkit` from the repository root with Node, Bun and the Xcode command line tools
installed. The trial opens a local engine check that turns blue for WebKit and orange for Chromium.
Both windows receive the same HTML. The page checks browser features and identification hints, and
shows grey if it cannot tell. The address appears in the terminal and lasts until the trial exits.
To choose a different starting address, run `bun run dev:webkit https://example.com/`.

The first window uses AppKit and WKWebView for both Bark’s UI and web pages. Press ⌘T and choose
**Open in Chromium** to send the current address to a second Bark window. The same action appears in
**Settings → General** (⌘,). Choose **Open in WebKit** in Chromium to go back. The source tab stays
open. Only HTTP and HTTPS addresses in the default profile can cross windows. The address includes
the query and fragment. An address with embedded credentials stays local. Each engine has its own
cookies, sign-ins and browsing history.

In WebKit, **Use Chromium for This Site** sends future addresses entered in the command bar for that
exact origin (scheme, host and port) to Chromium. Choose **Use WebKit for This Site** to undo it.
The rule lasts until the WebKit window closes. Links inside pages and redirects stay in their window.

The [launcher](../apps/shell/src/engine/trial/launcher.ts) starts castLabs Electron on demand and
reuses it. Five seconds after the last Chromium tab closes, the window quits if no overlay is open.
Chromium keeps its temporary profile and Widevine download until both engines exit. WebKit uses
in-memory website data. The trial leaves your regular Bark profile alone.

WebKit is experimental. Chrome extensions, Widevine and several desktop controls are unavailable
there. Chromium uses the regular Electron adapter. The development build lacks release
VMP signing, so a streaming service can still refuse playback. The release build remains Electron-only.

## Test FairPlay without an account on macOS

Run `bun run test:fairplay` and keep the window visible. This opens the public
[EZDRM demo](https://www.ezdrm.com/demonstration-of-shaka-player-security-ezdrm) in standalone
WebKit. Run `bun run package:hybrid --fairplay` for the same check in the packaged app after
switching from WebKit to Chromium and back. Only the explicit FairPlay tests add a Safari
compatibility token to the user agent so the demo selects its FairPlay stream. The test plays
muted and requires a license report, keys attached to the player and at least 60 video frame
callbacks over at least five seconds of playback.
The window closes automatically. The check depends on the network and the demo's status messages.
It cannot establish whether a subscription service will accept Bark.

## Try Netflix in WebKit on macOS

Run `bun run dev:netflix`. Sign in directly in the temporary WebKit window, select a profile and
play a full title. Leave that tab selected. The terminal reports whether the video clock advances
with MediaKeys attached. Confirm picture and sound in the player. A preview or a successful key
system request alone cannot establish that a protected title plays. Close the trial to discard
the session.

## Test a host

- `bun run check:engine` bundles the browser runtime, control server and in-memory host. It fails on
  a transitive import of Electron or its adapter. A separate browser build checks that the sidebar
  store stays independent of the host. CI runs both checks on Linux.
- `bun run test:once` checks delayed creation, failed creation, closure, crashes, history restoration,
  UI message isolation and private profile retirement without a native app.
- `bun run test:hybrid` opens a visible test window to exercise native clicks in both engines and the
  palette. It checks window and tab identities, the address, separate storage, the return through
  Settings and clearing the local site's storage in both engines. When the window is completely
  covered, the log reports a native hit test in place of click delivery. It also checks Widevine
  MediaKeys when the component is available.
- `bun run test:webkit` runs the offline browsing checks in WebKit, opens a local test page in Chromium
  from the palette, sends it back through Settings and checks site routing and idle shutdown. If the
  Widevine component loads, it also requests the key system and creates MediaKeys. The first download
  needs network access. The test reports a skipped Widevine check if the component misses its deadline.
- `bun run test:electron` runs the [smoke test](../apps/shell/src/engine/smoke.ts) with a fresh profile.
  It waits for both UI views, sends a command through the UI bridge, opens a tab, loads two local
  documents, reads the DOM, goes back, verifies script isolation and the sidebar title, then closes the
  tab. Electron also tests an unpacked extension and a private session's listener cleanup.

The reported time runs from host startup through the browsing checks. Builds and the additional
Electron checks are outside that measurement. A fresh Electron profile may wait for Widevine.
Only the dedicated FairPlay check attempts protected playback automatically.

## Add a host

Start with [the contracts](../packages/engine/src/Engine.ts) and
[the shared runtime](../apps/shell/src/runtime.ts). A development entry point supplies four services.

- `Engine` owns profile sessions, web pages, capabilities and optional automation. Map Bark's profile
  IDs to native storage inside the adapter. Release session handlers and preloads when its scope ends.
- `UiHost` loads Bark's built UI and handles its messages. Only the trusted main UI document receives
  the privileged bridge. Ordinary pages and subframes must never receive it.
- `WindowHost` owns native windows, view stacking, focus and layout.
- [`Desktop`](../packages/engine/src/Desktop.ts) supplies platform services such as paths and dialogs.

Compose them with `developmentBrowser(url).pipe(Layer.provideMerge(platform))`. The development
runtime supplies inactive updates and external links. Production provides those integrations in
[main.ts](../apps/shell/src/main.ts).

For an asynchronous host, see [the portable adapter](../apps/shell/src/engine/portable/platform.ts)
and its [in-memory transport](../apps/shell/src/engine/portable/memory.ts). Allocate a view ID immediately,
acknowledge it with `Ready` or `Failed`, and deliver events in order. The adapter buffers commands
until readiness and discards queued work on close. A native host in the same process can implement
the services directly, as Electron does.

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
assumes. Chrome's own Memory Saver is in Chrome's code rather than Chromium's content layer, so
Electron does not have it.

`Page.isInUse` reports additional activity the host can observe. Hosts may provide `Page.freezing` if
they can safely suspend a background page in place and resume it synchronously. A frozen page still
counts toward the live budget. Electron uses background throttling and skips freezing because taking
over the debugger would interfere with agents and DevTools. Sleeping releases the page and keeps its
history, independent of the profile's Archive deadline.
