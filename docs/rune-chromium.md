# Chromium in Rune (stages)

The Electron build drew its pages with Chromium. Rune drew them with WebKit alone until Chromium came
back through the Chromium Embedded Framework (CEF), as an engine of its own that a platform lists among
those it has: macOS lists Chromium then WebKit, in one window, and a platform with Chromium alone (a
Windows host, say) would list it by itself ([Add a host](engines.md#add-a-host)). How Chromium pages work
now is in [The Rune host](engines.md#pages-in-chromium). This page lists what they lack and the order the
rest arrives in.

Stock CEF is used, not a Chromium fork such as Helium or ungoogled-chromium. Neither of those ships a CEF
build, so using one means building CEF from Chromium's source with its patches: about 100 GB and hours a
build, again for every security release. Helium's own patches are GPL-3.0, which does not fit Bark's MIT
licence. ungoogled-chromium's are BSD and could be applied in a custom CEF build later, once a network log
shows which of Chromium's calls the switches in `bark-chromium` leave.

## Stage 1: pages (done)

CEF in the native process, on its own tagged channel of the native line (`"engine": "chromium"`, as
WebKit's is `"engine": "webkit"`), Chromium as the browser's engine with WebKit for the sites whose rule
names it, navigation and
history, titles, favicons, Find, zoom, muting, printing, Developer Tools, scripts and isolated worlds,
snapshots, crashes, links opened in a new tab or window (a popup, and a plain link pressed with ⌘, ⇧⌘, ⇧
or the middle button), `view-source:` pages, a page's `alert`, `confirm`, `prompt` and the question
before it leaves, and cookies for carrying sign-ins between engines.

## Stage 2: what a page asks of the browser (mostly done)

Each of these is a `transport.ts` event that WebKit's pages already send, which CEF now sends too:

| Done                                 | From CEF                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------- |
| Downloads                            | `CefDownloadHandler`, to `Download`, `DownloadProgress`, `DownloadDone`    |
| Camera, microphone, location         | `CefPermissionHandler`, to `Permission`                                    |
| HTTP sign-in                         | `GetAuthCredentials` (on Chromium's network thread), to `SignIn`           |
| Untrusted certificates               | `OnCertificateError`, to `Certificate`, with Chromium's name for the error |
| Links for other apps (`mailto:`)     | `OnBeforeBrowse` for a scheme that is not the web's, to `External`         |
| Clearing a site's data and the cache | DevTools `Storage.clearDataForOrigin` and `Network.clearBrowserCache`      |
| Clearing a profile's data            | Each origin it knows, as a site's; its folder, before Chromium opens it    |
| A page's dialogs                     | `CefJSDialogHandler`, as sheets, as WebKit's pages show theirs             |

Still to come:

| Missing                                | How                                                                                       |
| -------------------------------------- | ----------------------------------------------------------------------------------------- |
| `window.open` windows (sign-in popups) | Let CEF make the popup in a container of the shell's, so it keeps its opener (`popup`)    |
| Full screen                            | `OnFullscreenModeChange`, filling the window with the page's container                    |
| The tab's sound indicator              | Polling `HTMLMediaElement`s, since CEF's `AudioHandler` takes the sound from the speakers |

Today a page's popup opens as a tab, without its opener, which is why the smoke run checks an opener in
WebKit alone, and a tab has no sound indicator, which is why it checks a page's sound in WebKit alone.
Clearing a profile's data clears each origin the profile knows (`Known` in `bark-chromium`): every origin
its pages and their frames went to, kept beside its data so the list outlives the process. Data a site
stored partitioned under another site, as a third-party frame does, is keyed by both, and is cleared
only where `Storage.clearDataForOrigin` reaches it. A profile whose data Chromium has not opened in this
process has its folder removed whole. A download the shell starts with no Chromium page of the profile
open goes to WebKit. `cef::shutdown()` does not return in CEF 158: quitting closes every page and flushes
each profile's cookies, then gives Chromium a second before the process ends.
macOS gives the camera, microphone and location only to an app whose bundle says why it uses them, so
the bare executable refuses them unasked, in Chromium as in WebKit; Bark.app asks the person.

## Stage 3: an app bundle, the sandbox and signing (done)

Bark.app carries Chromium as the workspace build does, and Chromium is its engine
([What is in Bark.app](releasing.md#what-is-in-barkapp)). `scripts/pack-rune.sh` copies the framework the
build downloaded for the arch packed into `Contents/Frameworks`, and beside it the helper apps CEF lays out
on macOS: `bark-rune Helper.app` and its GPU, Renderer, Plugin and Alerts variants, each running
[a small executable](../apps/shell/native/chromium/helper/src/main.rs) that enters Chromium's sandbox, loads
the framework and hands the process to Chromium. It signs the framework, its libraries and each helper
with the hardened runtime, the Renderer and the GPU helper with `allow-jit`, and checks each.

`bark-chromium` tells the two apart by the helper beside the framework: in Bark.app the helpers run
sandboxed, found by CEF's name for them, and Chromium uses the keychain; the bare executable of a workspace
run is its own helper, unsandboxed, with a stand-in key (`use-mock-keychain`). `macos/engines.ts` looks
for the framework in `Frameworks` beside the native process's folder, so the shell finds it in both.

The smoke run passes against the packed app's own Node and native process (both engines, each alone; run
at once, Chromium's Picture in Picture check can miss its 10 seconds there as in the workspace). To run it,
build the smoke bundles (`BARK_RUNE_INPUT=offscreen bun run dev --smoke`), copy `smoke-launcher.js`,
`smoke-main.js` and `check.html` from `apps/shell/dist/rune` into a copy of the app's `Resources/app`, link
the repo's `packages` four folders above that, and run `Bark.app/Contents/MacOS/bark-node
…/smoke-launcher.js` with `BARK_UPDATES=0`.

Not yet checked: notarization itself (the dry run signs and verifies every piece), and an Intel app, which
the same steps pack from the `cef` crate's x86_64 download.

## Stage 4: Widevine (done, with two limits)

CEF ships no Widevine CDM, but CEF 158 is built with Widevine and Chromium's component updater, which
fetches Google's CDM. `bark-chromium` lets the updater fetch that one component and nothing else. Its
periodic check, which would ask Google for every component Chromium registers (19 in CEF 158: certificate
revocation lists, Safe Browsing's and Privacy Sandbox's lists, models and so on), waits a year, so no session
reaches it, and it sends Google no pings (`--component-updater=initial-delay=31536000,disable-pings`). Once
Chromium has registered its components, a moment after its context is up, it asks for Widevine alone
(`CefComponentUpdater::Update`, its id `oimompecagnajdejgnnjijobebaeigek`). The first launch downloads the
CDM into the Chromium folder's `WidevineCdm` in about 10 seconds. Later launches register it as Chromium
starts, and ask again only to update it. Every other component stays at version 0.0.0.0, not downloaded.
Only the Privacy Sandbox list CEF carries in the framework is installed.

The engine says where Widevine is (`EngineCapabilities.widevine`): `Pending` until Chromium says, `Ready`
once the CDM is installed, `Unsupported` when it could not be fetched (offline, say). A page loaded before
the CDM arrived may need loading again. In Bark.app the CDM runs in `bark-rune Helper`, which may load
Google's library ([What is in Bark.app](releasing.md#what-is-in-barkapp)). The Chromium smoke run waits for
the CDM and makes Widevine's MediaKeys in a page. It only warns when the CDM cannot be fetched. Widevine's
Angel One stream on Shaka Player's demo plays in a Chromium tab.

The two limits:

- **No H.264 or AAC.** CEF's builds leave out the codecs Chromium licenses (`proprietary_codecs`), so a
  Chromium page decodes VP8, VP9, AV1, Opus, Vorbis and FLAC, not H.264 or AAC. Widevine plays a site's
  VP9 or AV1 streams, and a site that sends only H.264 or AAC (Bitmovin's DRM demo, by its stream) plays
  nothing in Chromium, with Widevine or without. Those codecs need a CEF built with `proprietary_codecs`
  and `ffmpeg_branding="Chrome"`, which brings their licences. Until then such sites belong in WebKit
  (`site-engines.ts`).
- **No VMP without castlabs.** Widevine gives its better streams only to a browser signed for VMP. The
  release signs Bark.app with castlabs' EVS when it has an account for it
  ([VMP for Widevine](releasing.md#vmp-for-widevine)). Without one, Widevine plays at L3 alone, and sites
  may lower its quality or refuse it.

## Stage 5: extensions and agents

CEF's Chrome-style browsers load Chrome extensions. Bark's `Extensions` contract
(`packages/engine/src/Engine.ts`) comes back on Chromium pages through CEF's extension support:
installing from the Chrome Web Store, toolbar actions and popups, and native messaging, as
`docs/extensions.md` described them in the Electron build (in history at `87926c9`).

Agent control drives a tab through the DevTools protocol, which Chromium pages now speak
(`send_dev_tools_message`). The control server removed in `f037b2f` can drive Chromium tabs through it,
and leave WebKit tabs out as before.
