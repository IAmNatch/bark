# Swapping browser engines

Electron is Bark's production host. The in-memory host runs the same browser logic in tests.
Both use the same service contracts so a new host can be tested without changing tab or profile logic.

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

## Switch engines in one window on macOS

Beta builds on macOS 14 and later run Chromium and WebKit in one window. Sites open in Chromium. The
streaming services in `apps/shell/src/engine/site-engines.ts` open in WebKit, because they play in full
quality only through FairPlay. **Settings → General → Open this site in** picks the engine for the
shown site, and moves its tab. The command bar offers the same choice as **Use WebKit for This Site**
or **Use Chromium for This Site**, one entry per other engine. The choice is kept in `site-engines.json` in the browser's folder. Set
`BARK_HYBRID=1` or `0` to turn this on or off in any build, including `bun run dev`.

WebKit keeps each persistent profile's website data on disk, in a store whose UUID comes from the
browser's folder and the profile (`storeIdOf`). Private profiles keep it in memory. Extensions run in
Chromium tabs only.

Cookies are synced per site, the host's and its parent domains', before a page loads (see
[Cookies across engines](#cookies-across-engines)). A tab that switches engine makes the new engine's
cookies for its site match the old one's, deletions included. A tab that opens in an engine brings in
what changed in the engines that visited the site since the last sync, so a sign-in made in either
engine carries over and a sign-out does too. Local storage, IndexedDB, service workers and caches stay
with each engine, and a sign-in that lives on another domain (Prime Video's on amazon.com) carries
only once that domain's page opens in the other engine.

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
(`src/engine/holes.ts`). A Chromium page in Peek shows through the overlay that draws its card, and
through a WebKit tab under it, so any view can be over any other.

## The engine seam

Engines plug in behind [`EngineAdapter`](../packages/engine/src/Adapter.ts). An adapter has an id, a
name and a set of declared capabilities (`Extensions`, `FairPlay`, `CookieDelete`, `ClearOrigin` and so
on). It reports whether it is available now and as a stream, opens a session per profile, and creates
pages. Each page handle carries its engine's id and capabilities. Page ids come from one global
counter (`allocatePageId`), so they never say which engine made the page. A native host keeps its
own ids out of sight (`nativeIdOf` in the portable adapter).

The pieces, all under `apps/shell/src/engine/`:

- [`EngineRegistry`](../apps/shell/src/engine/registry.ts) holds the primary engine (the one that runs
  Bark's UI, Chromium in Electron) and any others from `EngineSetup`. `resolve(preferred, requirements)`
  returns the preferred engine if it is available and has every required capability, else the first
  one that does, else `EngineUnavailable`. The site's saved preference is never overwritten by what
  was resolved: a site set to WebKit opens in Chromium while WebKit is down, and in WebKit again once
  it is back. `openProfile` opens a session in each available engine.
- [`ProfileState`](../apps/shell/src/engine/profile-state.ts) is one profile across engines. `clear`
  runs a `ClearRequest` (`Origin`, `AllSites`, `Everything`, `Cache`) against every engine's store. An
  engine that lacks the capability fails with `UnsupportedOperation` rather than reporting success, and
  the stores that failed come back together in `ClearFailed` after the rest are cleared.
- [`EngineRouter`](../apps/shell/src/engine/router.ts) opens a page as one flow: resolve the engine,
  retire the old page, create the new one, let the browser attach it, sync cookies, load, and wait for
  the first commit. It annotates its spans and logs with the engine, an opaque profile id, the page id
  and the operation, never a cookie value or a full address.
- [Surfaces](../apps/shell/src/engine/surfaces.ts) say how each view is drawn: `Composited` by
  Electron, or `Native` by a host that draws over it. `mixedWindow` stacks every view in one order and
  tells each native host which of its views to show and which holes to cut.
- [`NativeHost`](../apps/shell/src/engine/webkit/host.ts) is the embedded WebKit host, acquired and
  released in a layer. If it fails to start, `main.ts` falls back to Electron alone.

Engine-specific behavior is decided by capabilities, not engine names: an extension-created tab
requires `Extensions`, so it opens in Chromium whatever the site's preference; extensions see only
pages in an engine that declares `Extensions`; a switch asks before unloading only when the old engine
declares `BeforeUnload`. Site preferences (`site-engines.ts`) store an engine id per origin, and keep
ids of engines that are not installed.

Failures are typed: `HostStartFailed`, `HostExited`, `ProtocolError`, `UnsupportedOperation`,
`ViewCreationFailed`, `MigrationFailed` and `EngineUnavailable`.

### Cookies across engines

[`makeCookieSync`](../apps/shell/src/engine/cookie-sync.ts) runs only when the source declares
`CookieRead` and the target declares `CookieRead`, `CookieWrite` and `CookieDelete`. A cookie's
identity includes its partition. Syncs for one site run one at a time.

- **Mirror**, used when a tab switches engine, makes the target equal the source for the site,
  deleting what the source lacks.
- **Merge**, used when a page opens, brings in cookies that are new or changed in the source since the
  last sync between those two engines, and deletes the ones the source deleted since then. Cookies the
  target set on its own stay.

Every cookie is tried. Failed writes and deletes come back as one `MigrationFailed` with counts, and
the page loads anyway after a warning. The router gives the sync two seconds.

### Add an out-of-process engine

An engine that runs in its own process and speaks the JSON-line protocol in
[`portable/transport.ts`](../apps/shell/src/engine/portable/transport.ts) needs no changes to the
browser, the registry or the router:

1. Write a layer that starts the process with `Effect.acquireRelease` and provides a `Transport`
   (with `isStopped` and `onStop`) and a `NativeSurfaceHost` that forwards `stack` to it. Fail with
   `HostStartFailed` if it cannot start, and quit the transport with `HostExited` when it exits.
2. Build the engine with `portablePlatform(transport, root, persistent)` and wrap it with
   `portableAdapter(engine, transport, { id, name, extra, capabilities }, surface)`, where `extra` lists
   capabilities the engine adds, such as `FairPlay`, `capabilities` replaces the list for an engine that does
   less than the protocol allows, and `surface` registers each view as `Surface.Native`.
3. Add the adapter to `EngineSetup.others`, as [`hybrid.ts`](../apps/shell/src/engine/electron/hybrid.ts)
   does for WebKit. It appears in Settings and the command bar, can be chosen per site and is skipped
   while it is unavailable.

An in-process engine implements `EngineAdapter` directly; `adapterOf` builds one from an `Engine`.

## Open sites in Ladybird (experimental, macOS)

[Ladybird](https://ladybird.org) is the third engine, registered the way the section above describes. It
has no embedding API, so Bark builds it from source with a host of its own:

1. `bun run build:ladybird` clones Ladybird at the release `apps/shell/scripts/ladybird.ts` pins into
   `~/.cache/bark/ladybird` (or `BARK_LADYBIRD_DIR`), adds Bark's host to its build, and builds both. It needs
   Xcode 26, Rust and the Homebrew packages that script lists. The first build takes an hour or more.
2. `bun run dev:ladybird` starts Bark with `BARK_LADYBIRD=1`, which turns on WebKit too. Set
   `BARK_LADYBIRD_HOST` to use a host built somewhere else. A packaged Bark never opens Ladybird.
3. **Settings → General → Open this site in**, or the command bar, puts the shown site in Ladybird. Without
   the host, Ladybird is not registered and its sites open in Chromium.

How it plugs in:

- `ladybirdHost` ([webkit/host.ts](../apps/shell/src/engine/webkit/host.ts)) acquires it with
  `Effect.acquireRelease`: the WebKit addon, on a channel of its own (`connect(receive, "ladybird")` in
  [embedded-webkit.c](../apps/shell/native/embedded-webkit.c)), so its commands, events and request serials
  never mix with WebKit's. Releasing it ends every Ladybird host. If it cannot start, Bark logs it and goes on
  without Ladybird.
- [hybrid.ts](../apps/shell/src/engine/electron/hybrid.ts) wraps it with `portableAdapter` as `Ladybird`,
  with exactly the capabilities it has: `Find`, `Zoom`, `Mute` and `ClearAll`. The registry and router do the
  rest. No cookie capability means the router never syncs cookies into or out of it (`CookieSync.canSync`),
  and `ProfileState` reports clearing one site or the cache as `UnsupportedOperation` instead of skipping it.
- Its pages register as native surfaces of their own host. Each host orders its own views in the window
  (`stack`), so between WebKit's and Ladybird's views the order follows host order.

`BarkLadybird` ([native/ladybird](../apps/shell/native/ladybird)) stands in for Ladybird's own UI. It starts
Ladybird's Hub, makes a Hub view for each page, and speaks the portable protocol on its standard input and
output. It draws nothing: Ladybird's Compositor commits each page into a CoreAnimation context, and
[ladybird.swift](../apps/shell/native/ladybird.swift) shows that context in Bark's window with a
`CALayerHost` and sends the page's mouse and key events back in Ladybird's terms.

Each website data store gets a host and Hub of its own, with its own Ladybird profile under the browser's
`Ladybird` folder (named by the store's ID), so profiles never share cookies or storage. A profile kept in
memory gets a host on a temporary folder, removed when the host ends. A host starts with the store's first
Ladybird page and reports `Started` once its Hub is up. When a host ends, Bark fails the requests it had
sent there, fails pages still being made, and shows the others as crashed; reloading one makes its view
again in a new host. A host that ends three times in 30 seconds before starting is not tried again until
that settles. The addon writes to hosts off the main thread and drops pointer moves while a host falls
behind, so a stalled host never stalls the window.

The host reports a navigation once its document commits (`view_top_level_navigation_commit`), not while
the address is provisional, and Back or Forward to an entry its view never had (a tab switched into
Ladybird, or woken) loads the address Bark remembers. Find reports Ladybird's own match count, zoom steps
to the nearest of Ladybird's levels, and mute is passed on.

What does not work yet:

- Cookies stay in Ladybird: a switch neither brings a sign-in in nor takes one out. Clearing all of a
  store's data ends its host and removes its folder; its pages crash and load again, signed out.
- Bark's scripts and page captures fail, and Ladybird's dialogs, permission prompts, context menus, file
  pickers and downloads have no UI. Alerts, confirms, prompts and file pickers answer as if dismissed.
- Text input goes key by key: no input methods, dead keys or Emoji & Symbols.
- A popup or a link with a target opens as a new Bark tab in its site's engine, with no link to its opener.
- The Hub protocol changes between Ladybird releases, so the host builds only against the pinned one.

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
- WebKit tabs do not download files or run extensions yet. With a WebKit tab shown, an extension's
  button acts on the last Chromium tab.
- The engine is chosen when a tab opens and when an address is typed. A link or redirect to a DRM site
  inside a Chromium tab stays in Chromium.
- Sync baselines live in memory, so the first sync after a restart merges without knowing what was
  deleted before it. Partitioned (CHIPS) cookies are not carried.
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

WebKit is experimental. Chrome extensions, Widevine, downloads and several desktop controls are
unavailable there. Chromium uses the regular Electron adapter. The development build lacks release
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
with no pressure adjustment. The normal target is about 1.5 live pages per GiB, with a minimum of six
and a maximum of 48. Protected pages count toward the target. Recently viewed pages get five minutes
of grace. Even within budget, unused pages sleep after 30, 60 or 120 minutes depending on RAM.
When available memory falls, the planner shortens those delays and raises the limit from two pages
per pass to four or six.

`Page.isInUse` reports additional activity the host can observe. Hosts may provide `Page.freezing` if
they can safely suspend a background page in place and resume it synchronously. A frozen page still
counts toward the live budget. Electron uses background throttling and skips freezing because taking
over the debugger would interfere with agents and DevTools. Sleeping releases the page and keeps its
history, independent of the profile's Archive deadline.
