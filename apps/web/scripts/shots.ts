/**
 * Photographs the browser for the landing page, from the landing page's own demo, so the picture that holds
 * the demo's place is the frame the demo starts on:
 *
 *   bun run build && bun run shots        (needs Chrome and `cwebp`, from `brew install webp`)
 *
 * It opens `dist` in a headless Chrome and takes the window in each theme, light and dark, the pieces of the
 * sidebar the cards show, and `og.jpg`, the picture a link to the page is shared with. The pictures go into
 * `public`; build again to have them in `dist`. `ask-*.webp` is macOS's own alert, taken by hand.
 */
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { $ } from "bun"
import { chromium, type Page } from "playwright-core"
import sizes from "../src/shots.json" with { type: "json" }
import { THEMES } from "../src/Shots.ts"

const dist = join(import.meta.dir, "../dist")
const out = join(import.meta.dir, "../public")
const work = mkdtempSync(join(tmpdir(), "bark-shots-"))

/** Where each piece is in the window, in points, and the theme it is taken in, that of its card. */
const PIECES = [
	{ name: "tabs", theme: "sky", x: 0, y: 389, ...sizes.tabs },
	{ name: "stop", theme: "rose", x: 0, y: 608, ...sizes.stop },
] as const

/** Leaves only the window on the page, without the shadow the page draws under it. */
const ALONE = `
	html, body { background: transparent !important }
	body { visibility: hidden !important }
	bark-demo { box-shadow: none !important }
`

const server = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch: async (request) => {
		const { pathname } = new URL(request.url)
		const file = Bun.file(join(dist, pathname === "/" ? "index.html" : pathname))
		return (await file.exists()) ? new Response(file) : new Response(null, { status: 404 })
	},
})
const browser = await chromium.launch({ channel: "chrome", headless: true })

const SCALE = 2

/** Encodes a picture, or the part of it in `crop`, in points. */
const encode = (
	png: string,
	name: string,
	crop?: { x: number; y: number; width: number; height: number },
) => {
	const part = crop ? [crop.x, crop.y, crop.width, crop.height].map((points) => String(points * SCALE)) : []
	return $`cwebp -quiet -q 84 -m 6 -sharp_yuv ${part.length ? ["-crop", ...part] : []} ${png} -o ${join(out, `shots/${name}.webp`)}`
}

const windows = async (page: Page, scheme: "light" | "dark") => {
	const encoding = []
	for (const [theme, label] of THEMES) {
		// A fresh demo each time: its agent starts to fill in the page after a few seconds.
		await page.goto(server.url.href)
		await page.waitForSelector("bark-demo[ready]", { timeout: 30_000 })
		await page.addStyleTag({ content: ALONE })
		await page.locator(`.swatch[aria-label="${label}"]`).evaluate((swatch: HTMLElement) => swatch.click())
		// All of it in view, at whole points, so no edge of the window is smeared over two pixels.
		const clip = await page.locator("bark-demo").evaluate((demo) => {
			demo.scrollIntoView({ block: "center", behavior: "instant" })
			const stage = demo.parentElement
			if (stage) stage.style.translate = `0 ${-(demo.getBoundingClientRect().top % 1)}px`
			const { x, y, width, height } = demo.getBoundingClientRect()
			return { x, y: Math.round(y), width, height }
		})
		// The theme fades in, and the orbs of the agent's three tabs and of its bar are drawn in its accent.
		await page.waitForTimeout(1200)
		await page.waitForFunction(() => {
			const films = document
				.querySelector("bark-demo")
				?.shadowRoot?.querySelectorAll<HTMLElement>(".orb > div > div")
			return films?.length === 4 && Array.from(films).every((film) => film.style.backgroundImage)
		})
		const png = join(work, `${theme}-${scheme}.png`)
		await page.screenshot({ path: png, clip, omitBackground: true })
		encoding.push(encode(png, `window-${theme}-${scheme}`))
		for (const piece of PIECES.filter((each) => each.theme === theme))
			encoding.push(encode(png, `${piece.name}-${scheme}`, piece))
	}
	await Promise.all(encoding)
}

try {
	await Promise.all(
		(["light", "dark"] as const).map(async (colorScheme) => {
			// The stage is 1120 points wide at this width, the window's own.
			const viewport = { width: 1440, height: 1100 }
			await windows(
				await browser.newPage({ viewport, deviceScaleFactor: SCALE, colorScheme }),
				colorScheme,
			)
		}),
	)
	const card = await browser.newPage({ viewport: { width: 1200, height: 630 }, colorScheme: "dark" })
	await card.goto(server.url.href)
	// The version would be out of date by the next release.
	await card.addStyleTag({ content: ".fine { visibility: hidden }" })
	await card.screenshot({ path: join(out, "og.jpg"), type: "jpeg", quality: 88 })
} finally {
	await browser.close()
	await server.stop(true)
	rmSync(work, { recursive: true })
}
