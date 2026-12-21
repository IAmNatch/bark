# Landing page

With Bun and Rust installed, run these commands from the repository root.

```sh
rustup target add wasm32-unknown-unknown
cd apps/web
bun run dev
```

Open [localhost:5198](http://localhost:5198) in a browser with WebGPU. The site loads the demo when
the window scrolls into view. The prerendered picture stays in place until Rune presents its first
frame. WebGPU requires a secure context, so use HTTPS when testing on another device.

Both `bun run dev` and `bun run build` build Bark's Rust renderer for WebAssembly. The first build
installs the matching `wasm-bindgen` CLI under Cargo's target directory if it is missing from your PATH.
Restart the dev server after changing Rust. The generated files in `public/rune` are ignored by Git.

The desktop shell and overlay share one canvas on the site. [Web.ts](../ui/src/rune/Web.ts) mounts
the same Effect UI components, compiles the same styles, and routes Rune events to the two views.
[web.rs](../ui/native/rune/src/web.rs) replaces the desktop process transport with WebAssembly calls.
The [demo shell](src/demo/shell.ts) keeps state in memory and supplies local documents and a simulated
agent. It has no access to the visitor's Bark profile or desktop commands.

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
