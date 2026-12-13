# Sharing site state between Chromium and WebKit

**Decision proposed for the macOS hybrid beta.** Let Bark remember which cookies the engines agreed on.
Keep credentials in the native profile stores. Reconcile at handoff first, then use observers to shorten
the window in which a stale session can return. Pilot localStorage separately for selected first-party
origins. Leave IndexedDB and sessionStorage alone.

The first success criterion is simple. Sign in on Chromium, switch to WebKit, sign out there, then reopen
in WebKit or switch back. Bark must never reseed a cookie it knows was deleted. A server may still reject
a copied session because of a device key, fingerprint, user agent or missing origin data. A fresh login is
an acceptable fallback. No design here transfers DRM licenses or adds WebKit extensions or downloads.

## Where the current copy loses information

In [browser.ts](../apps/shell/src/browser.ts), `switchPage` marks a switch only when already on the site.
`wake` waits up to two seconds before loading and guards against intervening navigation. A marked switch
uses Replace in either direction. A normal WebKit wake uses Fill from Chromium. Chromium wakes skip the
copy. [hybrid.ts](../apps/shell/src/engine/electron/hybrid.ts) pairs two sessions per profile.

[carryCookies](../apps/shell/src/engine/cookies.ts) upserts every matching source cookie for Replace and
only missing keys for Fill. Neither removes destination-only keys. For example, after WebKit deletes a
shared login, Fill sees exactly the same gap as on a first visit. Only a previous agreement or a witnessed
change distinguishes those cases. A deletion before the first baseline cannot be reconstructed.

## What the adapters can observe

### Chromium

- [Electron Cookies](https://www.electronjs.org/docs/latest/api/cookies) provides session-scoped
  `get`, `set`, `remove(url, name)` and `changed(event, cookie, cause, removed)`. Causes distinguish
  insertion, explicit removal, overwrite, expiry, expired overwrite and eviction. An overwrite removal
  can precede its replacement. Read the resulting state before acting. URL plus name cannot uniquely
  specify all domain and path variants. Test setting an expired cookie with the exact original scope,
  verify siblings survive and skip ambiguous deletes. [ElectronEngine.ts](../apps/shell/src/engine/electron/ElectronEngine.ts)
  currently reads `get({})` and filters by host, including paths other than the current request path.
- [Session](https://www.electronjs.org/docs/latest/api/session) offers `clearStorageData` by origin and
  storage types, including cookies, localstorage and indexdb. This is bulk erasure. Test the actual
  affected domains on Bark's castLabs Electron 45 build. The separate `clearData` API explicitly documents
  registrable-domain cookie clearing.
- [webContents.debugger](https://www.electronjs.org/docs/latest/api/debugger) can send CDP commands.
  [Storage](https://chromedevtools.github.io/devtools-protocol/tot/Storage/) gets, sets and clears cookies
  in a browser context and clears origin or storage-key data.
  [Network](https://chromedevtools.github.io/devtools-protocol/tot/Network/) describes cookie partition keys.
  [DOMStorage](https://chromedevtools.github.io/devtools-protocol/tot/DOMStorage/) lists, sets, removes and
  clears items and emits changes when enabled. [IndexedDB](https://chromedevtools.github.io/devtools-protocol/tot/IndexedDB/)
  lists databases, inspects schemas, pages through records and supports deletion, with no general record
  import. Probe experimental commands and profile targeting against the bundled runtime. Opening DevTools
  can detach the debugger, and Bark agents also use it. Reserve CDP for diagnostics and controlled tests.

### WebKit

- Use the profile's [WKWebsiteDataStore](https://developer.apple.com/documentation/webkit/wkwebsitedatastore)
  and its [WKHTTPCookieStore](https://developer.apple.com/documentation/webkit/wkhttpcookiestore).
  On macOS 14, enumerate with `getAllCookies`, set and delete individual `HTTPCookie` objects. Register a
  [WKHTTPCookieStoreObserver](https://developer.apple.com/documentation/webkit/wkhttpcookiestoreobserver)
  per store. `cookiesDidChange(in:)` identifies only the store. Diff snapshots to infer changes. Retain the
  observer and remove it at session teardown. The installed SDK dates bulk set to macOS 26 and URL lookup
  to 27. Bark's [Swift](../apps/shell/native/webkit.swift) `setCookies` already loops over individual sets.
- `WKWebsiteDataStore(forIdentifier:)` selects persistent data by UUID on macOS 14+. Keep the existing
  `storeIdOf(root, profile)` mapping and nonpersistent private stores. Fetching website data records lists
  types and display names. Removal takes records or a modification cutoff. Bark matches host suffixes
  against display names, so test sibling origins. Records expose no localStorage entries. The macOS 26
  fetch/restore API transports a serialized blob with limited type support and no documented Chromium
  interchange format. Avoid [private WebKit SPI](https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/API/Cocoa/WKWebsiteDataStorePrivate.h)
  such as `_WKWebsiteDataStoreConfiguration` and extended record fetches. Even outside the App Store,
  selectors and backing formats can change with an OS update.

## Phase 1 — reconcile at handoff

Extend [Engine.ts](../packages/engine/src/Engine.ts) with an optional `Session.cookieStore` capability
for complete scoped snapshots, exact deletion and a stream of change hints. Keep `setCookie` for imports.
Represent unsupported scope and incomplete reads explicitly. Today's `decodeCookies` drops malformed
entries and can turn a bad reply into an empty jar. Swift also skips failed conversions. Fail closed on
incomplete reads, and confirm writes by reading back. Add commands and typed events to
`apps/shell/src/engine/portable/{transport,platform}.ts` and the Swift bridge. Decode native input at the
boundary. Keep pure comparisons in `engine/cookies.ts`.

In a new `apps/shell/src/engine/storage-sync.ts`, build one coordinator per paired session inside
`hybrid.ts`'s scoped `createSession`. The following sketch uses the existing Session, SessionFailed and
SiteEngine types. Pair supplies the two raw sessions and the profile's metadata store.

```ts
interface Sync {
	readonly prepare: (
		url: string,
		to: SiteEngine,
		mode: "Fill" | "Replace",
	) => Effect.Effect<void, SessionFailed>
	readonly clear: (origin?: string) => Effect.Effect<void, SessionFailed>
}

export class StorageSync extends Context.Service<StorageSync, Sync>()("bark/StorageSync") {
	static layer = (pair: Pair) => Layer.effect(StorageSync, makeSync(pair))
}
```

Build the layer in the session scope, retain the service with the pair and delegate the existing
`EngineTrial.carryCookies` hook to `prepare`. Keep the navigation timeout and cancellation checks.
Include ordinary Chromium wakes for previously shared sites so a WebKit logout can reach them.
Already loaded pages and requests before reconciliation may still use stale credentials.

1. Serialize per profile. Read both stores once per batch. Index by normalized ASCII domain, host-only
   flag, exact path and name within the profile and supported partition. Compare keyed digests of the
   value and all effective attributes against the last verified agreement. Normalize expiration precision
   across engines. Creation and last-access times are unavailable in the common contract and reads are
   poor evidence of writes. Use a monotonic Bark revision for accepted transitions.
2. On first contact fill eligible missing cookies under the existing direction rules. Preserve divergent
   existing logins on ordinary opens. Allow the deliberate same-site switch to select the source on
   initial conflict. Record agreement only after verification. Subsequently propagate a one-sided update
   if its peer still matches the baseline. If both changed differently, leave both alone pending an
   explicit switch. Never resolve a conflict using the order in which asynchronous reads finish.
3. When a previously agreed key disappears, save a deletion marker (tombstone) before any fill.
   Delete the unchanged peer after a fresh check. If the peer changed too, quarantine the conflict,
   suppress copying either way and require fresh evidence of login. Expiry and policy eviction can look
   like logout in WebKit. Prefer losing that shared login to reviving it. Retire a marker after verified
   absence on both sides and draining older work, or a confirmed new login after deletion. Repeat
   reconciliation after crashes. Native stores lack compare-and-set, so concurrent writes can still race.
4. Persist only encrypted, versioned agreement metadata for persistent cookies, keyed per profile with
   OS-protected key material. Exclude it from folder sync, exports and telemetry. Keep session-cookie
   state and all private or disposable state in memory. Drop listeners, pending work and secrets on
   retirement. If metadata is unreadable, disable automatic refill until explicitly re-established.
5. Route site and full clears through a generation barrier. Stop admissions, invalidate queued writes,
   drain submitted native operations, clear both stores even if one fails, then verify and purge affected
   metadata. Keep a retry barrier on partial failure across restart. Include overlapping parent-domain
   cookies. Cache-only clears leave agreements intact. Profile deletion removes the ledger too.

### Eligibility before rollout

Preserve HttpOnly exclusively through native APIs. Preserve Secure, host-only scope, path, session
lifetime and absolute Unix expiry in seconds. Recheck expiry on apply and after clock changes. Enforce
[Set-Cookie constraints](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie),
including HTTPS and Secure for `__Secure-`, plus path `/` and no Domain for `__Host-`. Never weaken a
rejected cookie. Swift infers domain scope from a leading dot and maps an unknown secure SameSite policy
to None, while writing only Lax and Strict explicitly. Preserve unknown separately and skip unsafe
round trips. Test actual cross-site requests as well as native readback.

[Electron's Cookie object](https://www.electronjs.org/docs/latest/api/structures/cookie) and Bark's
CookieDetails lack a CHIPS partition key. A missing field cannot prove a cookie is unpartitioned.
Verify whether each supported API excludes or flattens partitioned entries with two top-level test sites.
Disable transfer where isolation cannot be established. Never flatten partitions, reintroduce data
purged by [WebKit tracking prevention](https://webkit.org/tracking-prevention/) or assume equivalent
third-party policies.

After logout tests pass, pilot a reviewed list alongside `site-engines.ts` for Prime Video. On explicit
opt-in, prepare the exact Amazon login hosts needed before redirects, retaining Amazon cookies on
Amazon domains in the other store. Never rewrite a cookie for primevideo.com, infer trust from redirects
or merge accounts across the group. Verify regional hosts separately.

## Phase 2 — use observers selectively

Subscribe before taking the baseline and rescan if dirtied during a read. Limit mirroring to enrolled
sites. Coalesce bursts into one outstanding scan plus a dirty bit, with bounded retries and backoff.
Filter WebKit's full jar in Swift before crossing N-API. Match pending writes by destination, key,
expected digest or absence and generation. Consume matching echoes after verification. Reconcile a
different value even during a write. Recheck at handoff after missed events. Measure scan latency,
queue depth, rejects and convergence using counts only. Stop automatic writes on repeated divergence.

A **canonical Bark jar** could persist encrypted cookie values, hydrate both sessions before first use
and journal observer changes through the same service. It adds a third credential store, key recovery,
crash replay and stale hydration while native requests still race observers. Reconsider only if measured
handoff failures justify it and attribute fidelity is proven.

Reject header proxying. Electron's [webRequest](https://www.electronjs.org/docs/latest/api/web-request)
can modify outgoing and incoming headers, but only the last listener per event runs. ElectronEngine
already owns `onBeforeSendHeaders`. [Session protocol handlers](https://www.electronjs.org/docs/latest/api/protocol)
take over schemes. [WKURLSchemeHandler](https://developer.apple.com/documentation/webkit/wkurlschemehandler)
cannot replace built-in HTTP(S). Header rewriting cannot unify script writes, workers and redirects.
A TLS proxy would expose credentials and require reproducing native cookie policy.

## Phase 3 — opt-in localStorage experiment

Capture a bounded string map before `switchPage` destroys the source, only for an exact committed
HTTPS origin (scheme, host, port) in the main frame. Abort on navigation, cancellation, opaque origins,
quota errors or mismatched profiles. Use Chromium isolated execution and a WebKit
[WKUserScript](https://developer.apple.com/documentation/webkit/wkuserscript) in a named
[WKContentWorld](https://developer.apple.com/documentation/webkit/wkcontentworld). Isolated globals
still share origin storage. Bind a dedicated WKScriptMessageHandler in that world, verify native frame,
security origin, view and navigation generation, bound and decode messages and remove the handler.
Never expose Bark's UI bridge or embed secrets in scripts that might execute after a redirect.

Start with selected missing preference keys, in memory, excluding auth tokens. Apply only after validating
the destination and offer one controlled reload if startup scripts already read storage. Document-start
injection cannot await an asynchronous host reply before page code. Do not promise atomic transfer.
Live mirroring would miss same-document writes via the
[storage event](https://developer.mozilla.org/en-US/docs/Web/API/Window/storage_event), and patching
Storage methods misses property assignments. Keep sessionStorage tab-local. IndexedDB needs site-aware
schema upgrades, structured clones, blobs, transaction consistency and coordination with workers.
Consider only application-specific export/import. Leave service workers, caches and engine files local.

## Release tests

- **Phase 1.** Extend [memory.ts](../apps/shell/src/engine/portable/memory.ts) and `platform.test.ts`
  with two jars, failed reads, delayed writes and restartable metadata. In Vitest cover both logout
  directions, identical names across paths, conflicts, clear races, profile isolation and related hosts.
  Run `bun run test:once` and `bun run check:engine`. Extend `bun run test:hybrid` with local HTTPS
  fixtures checking actual first-request headers, HttpOnly invisibility, prefixes, SameSite and partitions.
  Add a separate disposable persistent-profile relaunch test for tombstones.
- **Phase 2.** Simulate reordered echoes, eviction, overwrite pairs and dropped notifications. In the
  native smoke run simultaneous tabs, burst writes and private retirement. Assert bounded scans, no
  oscillation and no later writes after clear.
- **Phase 3.** Test origin checks and size limits in Vitest. The memory engine has no JS runtime.
  Preserve the smoke's default storage separation and test opt-in reload, redirect, iframe, port mismatch,
  cancelled switch and quota failure in both real engines.
