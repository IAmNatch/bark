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
quality only through FairPlay. **Settings → General → Open this site in WebKit** moves the shown site
either way, along with its tab. The choice is kept in `site-engines.json` in the browser's folder. Set
`BARK_HYBRID=1` or `0` to turn this on or off in any build, including `bun run dev`.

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
- WebKit tabs do not download files or run extensions yet. With a WebKit tab shown, an extension's
  button acts on the last Chromium tab.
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
