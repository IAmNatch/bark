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

## Test a host

- `bun run check:engine` bundles the browser runtime, control server and in-memory host. It fails on
  a transitive import of Electron or its adapter. A separate browser build checks that the sidebar
  store stays independent of the host. CI runs both checks on Linux.
- `bun run test:once` checks delayed creation, failed creation, closure, crashes, history restoration,
  UI message isolation and private profile retirement without a native app.
- `bun run test:electron` runs the [smoke test](../apps/shell/src/engine/smoke.ts) with a fresh profile.
  It waits for both UI views, sends a command through the UI bridge, opens a tab, loads two local
  documents, reads the DOM, goes back, verifies script isolation and the sidebar title, then closes the
  tab. Electron also tests an unpacked extension and a private session's listener cleanup.

The reported time runs from host startup through the browsing checks. Builds and the additional
Electron checks are outside that measurement. A fresh Electron profile may wait for Widevine.
The test does not attempt protected playback.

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
