# Landing page

With Bun and Rust installed, run these commands from the repository root.

```sh
rustup target add wasm32-unknown-unknown
cd apps/web
bun run dev
```

Open [localhost:5198](http://localhost:5198) in a browser with WebGPU. The site loads the demo when
the window nears the screen. The prerendered picture stays in place until Rune presents its first
frame. It is a frame of the demo too: run `bun run build && bun run shots` after changing how the demo looks. WebGPU requires a secure context, so use HTTPS when testing on another device.

Both `bun run dev` and `bun run build` build Bark's Rust renderer for WebAssembly. The first build
installs the matching `wasm-bindgen` CLI under Cargo's target directory if it is missing from your PATH.
Restart the dev server after changing Rust. The generated files in `public/rune` are ignored by Git.

The desktop shell and overlay share one canvas on the site. [Web.ts](../ui/src/rune/Web.ts) mounts
the same Effect UI components, compiles the same styles, and routes Rune events to the two views.
[web.rs](../ui/native/rune/src/web.rs) replaces the desktop process transport with WebAssembly calls.
The [demo shell](src/demo/shell.ts) keeps state in memory and supplies local documents and a simulated
agent. It has no access to the visitor's Bark profile or desktop commands.

The orb of an agent at work is not Rune's: as on the Mac, a shader draws its film once and a layer over
the canvas plays it. [orb.ts](src/demo/orb.ts) is the web's copy of
[Orb.swift](../ui/native/rune/Orb.swift), so change their shaders together.

### Explore the demo

Click the Lisbon illustration to ride tram 28 at night. Choose a flight or a room and check the new
total in Sheets. **Explore** opens Scout, which searches the local sites. Try `nasa.gov`, `spotify.com`,
or `woof` in the address bar. In Mail, reply “woof” to Ana to find a hidden journal entry.
All replies and bookings stay in the demo. **Reset demo** starts a fresh session.

Right-click a document to find text, open History, or manage extensions. The **+** in Site Controls
also opens the gallery. Pin Keepsake, then use its toolbar button to save a page to `library.example`.
Newsprint and Stardust affect the current site. Radio Dial opens the sequencer. Sound starts only
when the visitor presses Play. Switching tabs or leaving the page stops playback.

### Local page engine

[LocalEngine](src/demo/engine.ts) is an Effect layer. Its sessions implement the navigation subset of
Bark’s [Page contract](../../packages/engine/src/Engine.ts), including per-tab history and reload.
Each profile has its own visits, recently closed tabs, extension host and in-memory document data.
The [address resolver](src/demo/catalog.ts) maps recognized names to local HTTPS example origins.
Other input becomes a query for Scout. The demo never loads arbitrary URLs or third-party extensions.

[The document view](src/demo/pages.ts) uses the visitor’s browser for DOM layout, CSS and audio.
Each document gets a [PageContext](src/demo/document.ts). Use its navigation methods to go through
Bark’s tab history. Use its abort signal to dispose listeners and playback. Use unique state keys
for each app, sharing a key only for data that intentionally spans sites, such as the trip budget.
The [extension host](src/demo/extensions.ts) accepts only the bundled gallery entries.
[The demo tests](../ui/src/LandingDemo.play.test.ts) exercise the shared command bar, history,
profile boundaries, Site Controls and extension commands.

### Demo favicons

[The icon map](src/demo/icons.ts) supplies local PNG data URLs to Rune. Opening a demo page makes
no requests to the services pictured. The icons come from
[Gmail](https://www.gstatic.com/images/branding/product/1x/gmail_2020q4_48dp.png),
[Calendar](https://www.gstatic.com/images/branding/product/1x/calendar_2020q4_48dp.png),
[Figma](https://static.figma.com/app/icon/2/favicon.png),
[Sheets](https://www.gstatic.com/images/branding/product/1x/sheets_2020q4_48dp.png),
[Day One](https://dayoneapp.com/wp-content/uploads/2021/11/favicon-32x32-1.png),
[Linear](https://linear.app/favicon.ico?v=2),
[GitHub](https://github.githubassets.com/favicons/favicon.png)
([dark mode](https://github.githubassets.com/favicons/favicon-dark.png)),
[Google Flights](https://www.gstatic.com/images/branding/product/1x/travel_flights_48dp.png),
[Airbnb](https://a0.muscache.com/im/pictures/AirbnbPlatformAssets/AirbnbPlatformAssets-Favicons/original/d1fcc0b3-865f-485a-b28b-43ca0bf7c891.png?im_w=240),
[Google Weather](https://ssl.gstatic.com/onebox/weather/48/partly_cloudy.png) and
[Notion](https://www.notion.com/front-static/shared/logos/block-sticker-v3.svg).
