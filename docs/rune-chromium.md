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

## Stage 2: what a page asks of the browser (done)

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
| `window.open` windows (sign-ins)     | `OnBeforePopup`: CEF makes the popup in a window's container of Swift's    |
| Full screen                          | `OnFullscreenModeChange`, to `FullScreen`: the page fills the window       |
| The tab's sound indicator            | The page's media elements, told through the media binding, to `Audio`      |

A window a page opens with a size or `popup` (a sign-in, a payment sheet) is made by CEF itself
([`popups.rs`](../apps/shell/native/chromium/src/popups.rs)), in a window beside the browser's that
[`Popups.swift`](../apps/shell/native/chromium/Popups.swift) makes, as WebKit's pages open theirs: it keeps
`window.opener`, is no tab, closes with its page, and asks what it asks of the browser (signing in, a
certificate, the camera, a link for another app, a download) as its page; its dialogs are sheets over
its own window. Any other window a page opens is a tab, as before, and a link the shell lets be a window
(`popup`) opens the same way, with no opener. An element shown full screen is the page's `FullScreen`,
which the browser answers as Electron's did: the window goes full screen with the page filling it, and
comes back as it was. CEF tells only an `AudioHandler` that a page plays, and one takes the sound from the
speakers, so each frame says instead whether a media element of its own plays with its sound on
([`sound-page.ts`](../apps/shell/src/engine/chromium/sound-page.ts), counted per page in `sound.rs`). Web
Audio is not heard this way: a Chromium page that plays only through an `AudioContext` shows no sound, and
a muted page still counts as heard, as Chromium leaves the page playing. The smoke run checks a popup's
opener and a page's media sound in both engines, Web Audio in WebKit alone, and an element's full screen
filling the window in Chromium, when Chromium grants it: it grants full screen only to a window in front,
which a hidden window, or another engine's run beside it, often is not.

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

## Stage 4: Widevine

CEF has no Widevine. Sites that need it (Spotify, most streaming sites outside the FairPlay list in
`site-engines.ts`) play nothing in Chromium until they are moved to WebKit. Widevine needs a CDM that the
component updater fetches, which `bark-chromium` turns off, and a VMP signature on the app from castlabs'
EVS for anything above the lowest quality. The Electron build used castlabs' Electron. Here it means
letting the component updater fetch only the Widevine CDM, and signing the bundle with EVS in the release
build.

## Stage 5: extensions and agents

CEF's Chrome-style browsers load Chrome extensions. Bark's `Extensions` contract
(`packages/engine/src/Engine.ts`) comes back on Chromium pages through CEF's extension support:
installing from the Chrome Web Store, toolbar actions and popups, and native messaging, as
`docs/extensions.md` described them in the Electron build (in history at `87926c9`).

Agents (done): agent control drives a Chromium tab through the page's own DevTools protocol, as the
Electron build's `webContents.debugger` did, and a WebKit tab through WebKit's equivalents as before
([Agents](agents.md#on-the-rune-app)). Each command is an `agent` request on Chromium's line, which
`bark-chromium` sends the page's DevTools agent (`send_dev_tools_message`) in the session it names, and
the page's events come back while an agent drives it, through a `CefDevToolsMessageObserver` that reads
each message whole (`on_dev_tools_message`), since the parsed calls leave out the session. A driven
page's dialogs wait for the agent instead of showing as sheets. The pages agent control makes for itself
(devices, styled shots, `run_code`) are WebKit's; a platform with Chromium alone drives its tabs without
them.
