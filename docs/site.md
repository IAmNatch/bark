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

Primary download buttons use the latest stable release’s versionless installer name. The version beside
each button links to the notes for that published build, even if the shell has already bumped its version.

`/releases` lists stable and beta builds. Each has a page at `/releases/<version>` (without the tag’s
leading `v`), which **What’s new** opens after an update. These pages and the sitemap are generated
from `src/releases.json` during the build. They work without JavaScript.

Run `bun run sync:releases` in `apps/web` to refresh that snapshot from the public GitHub releases.
The sync keeps existing titles and derives new ones from the notes. Edit the title in the snapshot
for a shorter headline. Edit the notes on GitHub, as the next sync replaces them. Local builds use
the saved snapshot offline. `bun run deploy` syncs before building and publishing.

`/privacy` is the privacy policy (`src/Privacy.ts`): what Bark keeps on the computer, what it sends if the
user lets it and where that goes, written from the shell's `usage.ts`, `telemetry.ts`, `scrub.ts` and
`consent.ts`, and the events proxy, so it changes when they do. The app's welcome and Settings ▸ Privacy
open it. It is rendered into `dist/privacy.html` with the styles and without the script, as nothing on it
is touched; the footer links it, the changelog (the releases) and support (the releases repo's issues).
`public/` also has `robots.txt` and the PNG icons for what does not take `favicon.svg`,
drawn from `assets/brand` by `scripts/icons.sh`.

It is served from Cloudflare at [barkbrowser.com](https://barkbrowser.com/), as static assets with no
Worker code in front (`apps/web/wrangler.jsonc`). `bun run deploy` in `apps/web` builds it and publishes
it, with Wrangler signed in to the account the domain is in (`wrangler login`, or `CLOUDFLARE_API_TOKEN`
and `CLOUDFLARE_ACCOUNT_ID`). `public/_headers` sets how long the built files and the pictures are kept,
and `public/og.jpg` is the hero at 1200 by 630, the picture a link to the page is shared with.
