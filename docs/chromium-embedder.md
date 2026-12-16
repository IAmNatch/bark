# A Chromium embedder of Bark's own (design)

Bark's Chromium pages run on stock CEF ([Chromium in Rune](rune-chromium.md)). This page records where
that goes next and why: CEF built from source with the codecs now, and a Chromium embedder of Bark's own
later, if a spike shows it keeps Bark a browser of several engines. Nothing here is built yet beyond the
two build scripts.

## Why not stay on stock CEF

- **Codecs.** Stock CEF has no H.264 or AAC, which Electron had. Many sites' video and audio fail on it.
- **Extensions.** CEF hosts a page in Bark's window only as an Alloy browser (on macOS a browser given a
  `parent_view` is always Alloy, `cef_types_mac.h`). Alloy has no Chrome window or tab strip, so
  extensions see no tabs, toolbar clicks with no popup do nothing, and badges, context menus, the side
  panel and store installs are missing. Chrome-style browsers would have them, but each is its own
  single-tab popup window, never a tab of Bark's. [Extensions](extensions.md) covers what works today.

## Options weighed

| Option                                   | Verdict                                                                  |
| ---------------------------------------- | ------------------------------------------------------------------------ |
| CEF built with codecs                    | Now. Build flags only; no code changes; fixes the biggest regression.    |
| Patch CEF with a virtual Chrome window   | No. A fake window kept in step with Bark's tabs: a shim on interfaces    |
|                                          | Chromium is still changing, rebased each milestone, breaking quietly.    |
| Let Chromium own the window, Rune paints | No. Splits the window between two owners; fights Split View, Peek and    |
|                                          | WebKit tabs.                                                             |
| Full fork (Brave's kind)                 | No. Patches across the tree: a team's work every milestone.              |
| Chromium embedder of Bark's own          | The goal, after a spike. Chrome's browser logic is real, so nothing is   |
|                                          | faked; only Chrome's window and toolbar layer is replaced.               |
| Only the extension API Bark can honour   | The fallback if the spike fails: say plainly which extensions won't run. |

Astra (Codex) and Neon (Gemini) reviewed these. Both put codecs first, both ruled out the full fork and
CEF in Bark's window as Chrome-style; they differed on the second step, which led to the embedder.

## Rules: Chromium is an engine, not the app

The embedder must leave Bark a browser of several engines. Adding one later (Gecko, Servo, Ladybird) should
cost what it does now: one adapter.

- **Bark owns windows, tabs, their order and sessions**, in its engine-neutral model
  ([Ownership](engines.md#ownership)), behind the boundaries `scripts/check-engine.ts` enforces. Each Bark
  window has one real Chrome browser object holding that window's Chromium tabs only. It follows Bark's
  order and active tab; Chrome never decides them.
- **Rune and the Effect UI stay Bark's.** Chrome gives page content and its own extension surfaces (an
  action's popup, the side panel) as views Rune places, as CEF's views are placed today. WebKit's
  `WKWebView`s live in the same process.
- **Chrome does what belongs to one page**: extensions, Developer Tools, codecs, Widevine, autofill inside
  the page.
- **Bark does what spans tabs**: history, bookmarks, passwords, downloads, sync and the permissions UI.
  Chrome's own password manager or history would leave WebKit tabs without them.
- **The Chromium adapter stays one adapter.** Replacing CEF touches `engine/chromium` and `native/chromium`
  and nothing in the browser layer, which keeps talking to [`NativeEngine`](../apps/shell/src/engine/portable/native.ts).
- Extensions run on Chromium tabs only, as on any browser of several engines: WebKit has no Chrome
  extension API.

## The spike

Two weeks, on Chromium 158.0.8127.108 (the version CEF 8127 is built on), built with
`scripts/build-chromium.sh`.

1. Build plain Chrome on this Mac and time it.
2. Replace Chrome's window and toolbar layer (`BrowserView` and what it owns) with one window whose
   interface Rune draws, holding a real Chrome browser object and its tab list.
3. Drive that tab list from outside, as Bark's model would: open, close, move and activate tabs.
4. Load uBlock Origin and 1Password.

It passes if:

- an extension's service worker sees `chrome.tabs` events for tabs Bark opened, moved and closed;
- clicking an action with no popup runs it, and a badge shows;
- `activeTab` is granted by that click, and not otherwise;
- an action's popup opens where Rune places it;
- a store install verifies the package's signature and auto-updates;
- the patches stay at Chrome's UI edge, and nothing changes in Bark's browser layer.

It stops if keeping Bark's model in charge needs invasive patches to `TabStripModel` or the code around it,
or if the patches reach well beyond the UI layer. Then the fallback is the honest extension subset.

## Cost

- **Rebasing.** Chrome ships a milestone every few weeks, and CEF does the rebase for Bark today. The
  embedder needs a dedicated owner for it, not a side task.
- **A rewrite of the native Chromium layer.** `native/chromium` (Rust over CEF) goes; the Effect UI, the
  Node shell and WebKit stay.
- **Builds.** A full Chrome build is heavier than CEF. Releases use prebuilt archives with a recorded
  SHA-256, so an app release never waits on a Chromium build.

## Building CEF with codecs

`scripts/build-cef.sh [arm64|x64]` builds CEF at the commit the `cef` crate ships (`CEF_COMMIT`), with
`proprietary_codecs` and `ffmpeg_branding=Chrome`, with FFmpeg linked into the framework as in Chrome.
FFmpeg as its own library (`is_component_ffmpeg`, as Electron ships it) breaks CEF's build: the V8 snapshot
generator it builds and runs cannot find `libffmpeg.dylib`. It leaves a minimal distribution in `binary_distrib`, laid out as the one the crate downloads, which
goes in `dist/rune/cef` in its place. Each arch takes its own build. Bump `CEF_COMMIT` whenever the crate
moves.

`CHROMIUM_CHECKOUT` builds that CEF on a newer Chromium tag of the same branch than the one CEF pins, for
Chrome's security fixes before CEF releases a build with them. CEF's API, and so the `cef` crate, stay the
same. It is `158.0.8127.137` now, on CEF 158.0.7 (pinned to `158.0.8127.108`). Empty it, or drop it, when
`CEF_COMMIT` moves to a CEF on that Chromium or newer.

- **CEF's own patches** are made for CEF's pin. Where one no longer applies, a rebased copy goes on CEF's
  checkout first, before CEF's patcher runs: `chromium/patches/cef-chromium-<version>.patch`. On
  `158.0.8127.137`, that is `chrome_browser_dialogs_widget.patch`, because Chromium's fix for a use after free
  rewrote the modal dialog manager.
- **A new checkout:** `scripts/build-cef.sh` builds without Chromium's history. Moving a checkout to another
  Chromium would delete it and its builds, so the script stops instead. Build in a new `BARK_CEF_ROOT` (about
  120 GB more).
- **Time:** a full build takes about six hours on an 18-core Apple Silicon Mac, after a sync of an hour or
  more.

To ship one:

1. Set a new tag in `chromium/cef-build.json` (`cef-158.0.7-bark.<n>`; a tag's assets are never replaced).
2. Run `BARK_CEF_ROOT=<new dir> scripts/build-cef.sh`, then `BARK_CEF_ROOT=<new dir> scripts/package-cef.sh
   --upload`, which records the archive's SHA-256 (and the Chromium it is built on) in the manifest.
3. Commit the manifest. CI and releases then pack that build.

Before it ships:

- the framework's architecture, version and hash are checked, not taken from the first match in
  `dist/rune/cef`;
- H.264 and AAC play in the smoke run;
- counsel confirms the codec patents (Electron shipped the same codecs, so that exposure is unchanged) and
  what LGPL asks of FFmpeg linked statically, where Electron shipped it as its own library.

## Order

1. Fix the extension issues reviewers found: package signatures, tab ids a page can forge, the popup's tab
   address and title, and other browsers' native hosts (done); whether extensions follow the person into
   Private, as in the Electron build, is still to decide. Chromium's shutdown, which reviewers thought
   force-exited before it saved its data, takes 30–60 ms; its limit is now 5 s, not 1 (done).
2. Ship CEF with codecs.
3. Split release branches so Electron's stable line can still ship, then ship Rune as a beta with a tested
   way back.
4. Run the spike, and decide. Begun as a patch to CEF rather than to Chrome (`chromium/patches`, built by
   `scripts/build-cef.sh`): Bark's pages are tabs of a Chrome `Browser` per Bark window, whose window is
   Bark's, and extensions see and act on them as on Chrome's (`docs/extensions.md`). Of the pass marks,
   tab events, clicks without a popup, badges, `activeTab` and popups placed by Rune hold; store updates,
   context menus and the side panel are still to do.
