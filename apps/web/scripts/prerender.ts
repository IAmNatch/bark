/**
 * Renders the pages into the HTML Vite built, so each holds its words and its head as it arrives, before
 * any script runs:
 *
 *   vite build && bun scripts/prerender.ts
 *
 * The landing page goes into `dist/index.html`, and `src/main.ts` hydrates what is already there. The
 * privacy policy, release archive, individual notes and the page for a missing address use the same styles
 * without the script.
 */
import { fileURLToPath } from "node:url"
import { HtmlServer } from "@effect/ui/html"
import { Effect } from "effect"
import { Page } from "../src/Page.ts"
import { releasePage } from "../src/Releases.ts"
import archiveData from "../src/releases.json" with { type: "json" }
import { PRIVACY_PATH, releasePath, RELEASES_PATH, SITE_URL } from "../src/release.ts"
import { MissingNotes, NotFound } from "../src/NotFound.ts"
import { Privacy } from "../src/Privacy.ts"

const dist = (name: string) => fileURLToPath(new URL(`../dist/${name}`, import.meta.url))

function fail(message: string): never {
	console.error(message)
	process.exit(1)
}

/** The script Vite adds to load the app, only used on the landing page. */
const MODULE_SCRIPT = /<script type="module"[^>]*><\/script>\s*/
/** The chunks Vite has the browser fetch ahead for that script, which a page without it never runs. */
const MODULE_PRELOADS = /<link rel="modulepreload"[^>]*>\s*/g

const built = await Bun.file(dist("index.html")).text()

/** What a render gives, as far as the HTML needs it. */
interface Rendered {
	readonly htmlAttributes: string
	readonly head: string
	readonly html: string
	readonly model: unknown
}

/**
 * Puts a rendered page into `template` and writes it to `dist/<name>`, with `state` beside it to hydrate it
 * from, or nothing for a page that is not hydrated.
 */
const write = async (name: string, template: string, page: Rendered, state: string) => {
	if (page.model === undefined) fail(`${name} failed to render`)
	/** Each place the page goes, and what goes there. Functions, so a `$` in it stays a `$`. */
	const places: ReadonlyArray<readonly [string, () => string]> = [
		["<html>", () => `<html ${page.htmlAttributes}>`],
		["<!--head-->", () => page.head],
		['<div id="app"></div>', () => `<div id="app">${page.html}</div>`],
		["<!--state-->", () => state],
	]
	const rendered = places.reduce((html, [place, content]) => {
		if (!html.includes(place)) fail(`the built HTML has no ${place} to render ${name} into`)
		return html.replace(place, content)
	}, template)
	await Bun.write(dist(name), rendered)
	console.log(`prerendered ${dist(name)}`)
}

// `static` marks the HTML as built ahead of time rather than rendered for this request.
const page = await Effect.runPromise(HtmlServer.renderToHtml(Page, {}, { static: true }))
const privacy = await Effect.runPromise(HtmlServer.renderToHtml(Privacy, {}, { static: true }))

if (!MODULE_SCRIPT.test(built)) fail("the built HTML has no module script to leave out of privacy.html")
const template = built.replace(MODULE_SCRIPT, "").replace(MODULE_PRELOADS, "")
await write("privacy.html", template, privacy, "")
const paths = ["", PRIVACY_PATH, RELEASES_PATH]
const archive = await Effect.runPromise(HtmlServer.renderToHtml(releasePage(), {}, { static: true }))
await write(`${RELEASES_PATH}.html`, template, archive, "")
// Resolve the same stylesheet, icons and links one directory down.
const nested = template.replace("<head>", '<head><base href="../">')
for (const release of archiveData.releases) {
	const path = releasePath(release.version)
	const detail = await Effect.runPromise(
		HtmlServer.renderToHtml(releasePage(release), {}, { static: true }),
	)
	await write(`${path}.html`, nested, detail, "")
	paths.push(path)
}
// Served at any address the site has nothing for, however deep, the nearest one: links resolve from the root.
const rooted = template.replace("<head>", '<head><base href="/">')
const notFound = await Effect.runPromise(HtmlServer.renderToHtml(NotFound, {}, { static: true }))
await write("404.html", rooted, notFound, "")
const missingNotes = await Effect.runPromise(HtmlServer.renderToHtml(MissingNotes, {}, { static: true }))
await write(`${RELEASES_PATH}/404.html`, rooted, missingNotes, "")
await Bun.write(
	dist("sitemap.xml"),
	`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${paths.map((path) => `	<url><loc>${SITE_URL}${path}</loc></url>`).join("\n")}
</urlset>
`,
)

await write(
	"index.html",
	built,
	page,
	`<script type="application/json" id="state">${HtmlServer.serializeState(page.state)}</script>`,
)
