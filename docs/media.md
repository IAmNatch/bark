# Media

As in Arc, while a tab other than the one on screen plays audio or video, a player sits at the sidebar's
foot: the media's artwork, title and site, with play and pause, previous and next track, and mute. Click
the artwork or the title to go to the tab. It shows the tab heard most recently, one still playing before
one that was paused, and stays for a paused tab until the tab loads another page, sleeps or closes. A tab
row whose page is making sound shows a speaker; click it to mute the tab (a muted tab keeps a crossed-out
speaker to unmute it). A tab left while it plays a video with sound floats the video in Picture in
Picture, and takes it back on return. So does Bark itself: switching to another app, minimizing or hiding
the window floats the video on screen, and coming back to the window takes it back.

The title, artist and artwork come from the page's Media Session when it sets one, and otherwise the
player shows the tab's title and icon. The icon is drawn at its own size on a tile of its colour, not
stretched to the artwork's, and it is also what shows when the artwork does not load. A script WebKit runs in each tab's page before the page's own, in the page's world
(`apps/shell/src/engine/webkit/media-page.ts`, installed by `webkit/Pages.swift`), watches the session from inside
the page and reports it from the top frame to the shell (`MediaReport`, on the `barkMedia` message handler);
the player's buttons call the handlers the page gave the session (`mediaAction`, run as a click). Without a handler, play and pause act on the page's media
elements that make sound (a muted clip looping in a header is left alone); previous and next need the
page's own, so they are dimmed without one. Artwork shows only from `http(s)` URLs. Media playing in a frame
of another site (a YouTube player embedded in an article) reports nothing, so the player shows the tab,
and plays and pauses the media in every frame.

Protected video (Prime Video, Netflix, Disney+) uses Widevine DRM: Bark ships castLabs' Electron build
(`+wvcus`), waits for Widevine's CDM (`components.whenReady()` in `ElectronEngine.ts`), VMP-signs packaged
macOS and Windows builds with castLabs EVS, and grants `Bark Helper.app` `disable-library-validation` on
macOS so Google's signed CDM loads under the hardened runtime.

## Protected media in WebKit

The big streaming services refuse a Chromium without Widevine's Verified Media Path, or play it at low
quality, and every one of them serves FairPlay to Safari. So with both engines in the window
([engines](engines.md#pages-in-chromium)), their players open in WebKit, which plays FairPlay, and a site
whose Widevine fails in Chromium moves there by itself. WebKit's pages say they are Safari
(`Version/<Safari's version> Safari/605.1.15`, `safariToken` in `PageEngine.swift`), since the services
choose their DRM by browser. The rules are in [`site-engines.ts`](../apps/shell/src/site-engines.ts), after
Cra's `ProtectedMediaSites`.

- **The services' players** open in WebKit: `open.spotify.com`, `netflix.com`, `primevideo.com`,
  `disneyplus.com`, `max.com`, `hbomax.com`, `tv.apple.com`, `music.apple.com`, `hulu.com`, `peacocktv.com`,
  `paramountplus.com`, `listen.tidal.com`, `www.deezer.com`, `crunchyroll.com`, `hotstar.com`,
  `jiohotstar.com`, Tencent Video (`v.qq.com`), Joyn (`joyn.de`, `.at`, `.ch`), Rakuten TV (`rakuten.tv`),
  and SkyShowtime, NOW (`nowtv.com`), WOW (`wowtv.de`) and Showmax, which run on Sky's and Peacock's
  platforms. A host covers its subdomains, and a path is matched without regard to case. They are the players, not whole domains: other sites sign in with Spotify, Tidal and Deezer
  through `accounts.spotify.com`, `login.tidal.com` and `connect.deezer.com`, and a sign-in has to finish in
  the engine it started in. Amazon has path rules: Prime Video at `amazon.<store>/gp/video` and Amazon Music
  at `music.amazon.<store>`, for Amazon's twelve stores that serve them there; Amazon's shop and its sign-in
  stay in Chromium. A choice is kept under the entry the page falls under (`max.com` for `play.max.com`,
  `amazon.com/gp/video` for Prime Video, so the shop is left alone), and otherwise under the site's host,
  where it holds for the host's subdomains too.
- **A site whose Widevine fails** moves to WebKit as if it were listed. Every frame of a Chromium page runs
  a script before the page's own ([`widevine-page.ts`](../apps/shell/src/engine/chromium/widevine-page.ts),
  installed with the media player's), which wraps the page's Encrypted Media Extensions and watches
  playback only: keys of Widevine that a `<video>` or `<audio>` element was given (`setMediaKeys`), and
  then the licence refused (`MediaKeySession.update` rejected), every key `output-restricted` or
  `internal-error`, a licence request unanswered for 10 seconds while its session stays open, or the session
  closed before its licence came while no licence had worked in the frame yet (SoundCloud's player, which
  is refused with a 403 it never hands the session, closes the session and tries the next track). A page
  that only asks for Widevine, as fingerprinting scripts do, a session no element plays, a track skipped
  after a licence worked, and a film that plays (one usable key is enough) tell nothing; a server
  certificate answered is no licence. Each session tells
  once, through the media player's binding (`widevine` there, `bark:widevine` to the shell), which the shell
  decodes (`WidevineFailure`) before it believes it.
- **The move** (`widevineFailureMove`): the tab's page opens again in WebKit at its address, in its place,
  with the site's cookies, which both engines share through the profile's store (`hybrid.ts`), so it
  arrives signed in; once the Chromium page has gone, the site is kept in WebKit in `site-engines.json`. A
  tab that closes meanwhile, or a page that keeps itself with "Leave this site?", moves nothing. Not from
  the Private profile, which keeps nothing, not for a site the person keeps in Chromium, and not for a
  mixed site (below). A page of a site that already opens in WebKit but is in Chromium (a tab open before
  its site moved, or a link or a server's redirect that took it there: Bark does not yet stop a Chromium
  page's own navigation to a WebKit site, as Cra does) moves alone when its Widevine fails, and the site's
  rule stays as it was. Other tabs of a moved site go to WebKit when Bark opens their page again (woken,
  or an address typed).
- **Telling**: as a site moves, a toast says so ("Moved soundcloud.com to WebKit") for six seconds, three
  times a shortcut's toast. That is once a site: moved, its pages are WebKit's, and taken back it is kept in
  Chromium. A move from a tab in the background, or under an overlay, shows no toast; Site Controls' row
  says where the tab is.
- **Taking it back**: Site Controls' WebKit row is on while the tab's page is WebKit's. A press moves the
  site and the tab to the other engine, and a site moved to Chromium is kept there: its Widevine failing
  moves it no more. Turned on again, the site is back in WebKit; a listed service turned back on is listed
  again rather than chosen. A tab that is not in its site's engine is taken to it instead. The site's
  switch is in Settings ▸ General too.
- **Mixed sites**: YouTube (without `music.youtube.com`) and Fandango at Home (`athome.fandango.com`) have
  bought and rented films among ordinary videos, and moving them whole would take every page's extensions
  for a few films. Their Widevine failing moves nothing.

**Not seen:** a player frame from another site. It runs in another renderer process, and the script goes in
through the page's own DevTools session (`Page.addScriptToEvaluateOnNewDocument` in
`apps/shell/native/chromium`), which does not reach it; that needs the session to attach to such frames, or
the script to be injected from the renderer. A player frame of the page's own site runs the script, and its
failure counts for its page.

Tested by the rules' table tests (`site-engines.test.ts`), the script on a stand-in of the Encrypted Media
Extensions (`widevine-page.test.ts`), a Play test of the move, its toast and Site Controls' row
(`WidevineHandoff.play.test.ts`), and the smoke run (`checkWidevineHandoff`), whose check site has a Clear
Key player (`CHECK_WIDEVINE` in [`check.ts`](../apps/shell/src/engine/trial/check.ts)) that the run watches
as Widevine (`BARK_WIDEVINE_KEY_SYSTEMS=org.w3.clearkey`): its licence refused in Chromium, the tab reopens
in WebKit and says so, and the switch takes it back. No real DRM and no account are needed. Whether a real
service that is not listed moves and then plays needs an account, and is checked by hand.
