# The landing page

`apps/web` is Bark's landing page. It opens and closes on a dark stage with one ribbon of light across it,
in the colours the intro floods in with, under film grain (`src/ribbon.svg`); between the two it is paper
and ink, light or dark as the system is. It is one Effect UI component (`src/Page.ts`).
`bun run build` in `apps/web` builds it with Vite and then renders it into `dist/index.html`
(`scripts/prerender.ts`, with `HtmlServer.renderToHtml`), so the words and the head are in the HTML as it
arrives, and `src/main.ts` hydrates it. `dist/` is the whole site, with relative paths, for any static
host. `bun run dev` in `apps/web` serves it at `http://localhost:5198`, mounted in the browser instead.

The browser on the page is the browser, photographed: the window in the hero, in each theme the swatches
under it offer, and the pieces of it on the cards (an agent's group in the sidebar, the Stop bar, the
question Bark asks before an agent types into a password field). The pictures in
`public/shots` and the pieces' sizes in `src/shots.json` are committed. The script that took them drove
the Electron app, which is gone; they are taken by hand until the Rune app has a script of its own.

Nothing on the page moves unless the reader makes it. Primary download buttons point to the latest release's
version-less installer names (`ASSET_NAMES = "Stable"` in `src/release.ts`), while the displayed version and
portable archives (`.zip`, `.tar.gz`) come from `apps/shell/package.json` so redeploying after a release
keeps them in sync. Both Apple silicon and Intel Mac disk images are built and offered: Chromium names its
architecture when asked, and other browsers name the graphics card WebGL draws with (`macChipOf` in
`src/downloads.ts`), so the visitor's chip is placed first with the other underneath. Safari hides the card,
so there the button stays "Download for Apple silicon" with the Intel disk image beneath it.

`/privacy` is the privacy policy (`src/Privacy.ts`): what Bark keeps on the computer, what it sends if the
user lets it and where that goes, written from the shell's `usage.ts`, `telemetry.ts`, `scrub.ts` and
`consent.ts`, and the events proxy, so it changes when they do. The app's welcome and Settings ▸ Privacy
open it. It is rendered into `dist/privacy.html` with the styles and without the script, as nothing on it
is touched; the footer links it, the changelog (the releases) and support (the releases repo's issues).
`public/` also has `robots.txt`, `sitemap.xml` and the PNG icons for what does not take `favicon.svg`,
drawn from `assets/brand` by `scripts/icons.sh`.

It is served from Cloudflare at [barkbrowser.com](https://barkbrowser.com/), as static assets with no
Worker code in front (`apps/web/wrangler.jsonc`). `bun run deploy` in `apps/web` builds it and publishes
it, with Wrangler signed in to the account the domain is in (`wrangler login`, or `CLOUDFLARE_API_TOKEN`
and `CLOUDFLARE_ACCOUNT_ID`). `public/_headers` sets how long the built files and the pictures are kept,
and `public/og.jpg` is the hero at 1200 by 630, the picture a link to the page is shared with.
