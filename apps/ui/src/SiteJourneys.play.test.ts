import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import type { Browser } from "../../shell/src/browser.ts"
import { CHECK_MS } from "./motion.ts"
import { MENU_EXIT_MS } from "./overlay-exit.ts"
import { publish, publishUntil, withBrowserPlay } from "./test-browser-play.ts"

const button = (name: string | RegExp) => HtmlLocator.role("button", { name })
const controls = HtmlLocator.role("dialog", { name: "Site Controls" })
const openControls = (browser: Browser["Service"], url: string) =>
	Effect.gen(function* () {
		browser.openTab(url, true, "Today")
		yield* publish
		browser.run({ _tag: "OpenSiteControls", anchor: { x: 120, y: 20, width: 28, height: 28 } })
		yield* publish
	})

it("saves a Boost for its host, restores hidden elements and deletes it without disturbing another site", () =>
	withBrowserPlay(({ play }, browser) =>
		Effect.gen(function* () {
			const visit = (url: string) =>
				Effect.gen(function* () {
					yield* play.keydown("document", "Escape")
					yield* publish
					yield* openControls(browser, url)
				})
			yield* openControls(browser, "https://first.example/")
			const create = button(/^Boost first\.example/)
			yield* play.click(create)
			yield* publish
			const boost = browser.state().site?.boost
			if (!boost) return yield* Effect.die(new Error("Missing newly created Boost"))
			yield* play.click(button("Sepia"))
			yield* publish
			yield* play.click(button(/^Code/))
			const css = "body { color: teal }"
			const field = Locator.attr("placeholder", "body { … }")
			yield* play.type(field, css)
			yield* play.click(button("Save"))
			yield* publish
			expect(browser.state().site?.boost).toMatchObject({ id: boost.id, colors: "Sepia", css })

			yield* visit("https://second.example/")
			expect(browser.state().site?.boost).toBeNull()
			yield* play.click(button(/^Boost second\.example/))
			yield* publish
			yield* play.click(button("Serif"))
			yield* publish
			const second = browser.state().site?.boost
			expect(second).toMatchObject({ host: "second.example", font: "Serif" })

			yield* visit("https://first.example/article")
			yield* play.expect(button("Sepia")).toHaveAttribute("aria-pressed", "true")
			// The page picker normally supplies these selectors from a live document.
			browser.run({ _tag: "ChangeBoost", id: boost.id, change: { zaps: [".ad", ".banner"] } })
			yield* publish
			const restore = button("Show Zapped Elements Again")
			yield* play.click(restore)
			yield* publish
			yield* play.expect(restore).toBeAbsent()
			expect(browser.state().site?.boost).toMatchObject({ zaps: [], css })
			yield* play.click(button(/^Code/))
			yield* play.expect(field).toHaveValue(css)
			yield* play.click(button("Delete Boost"))
			yield* publish
			yield* play.expect(create).toExist()
			expect(browser.state().site?.boost).toBeNull()
			yield* visit("https://second.example/article")
			expect(browser.state().site?.boost).toEqual(second)
			yield* play.expect(button("Serif")).toHaveAttribute("aria-pressed", "true")
		}),
	))

it("dismisses only the menu above Site Controls and shares the current URL at the button coordinates", () => {
	const shared: Array<{ url: string; x: number; y: number }> = []
	return withBrowserPlay(
		({ play }, browser) =>
			Effect.gen(function* () {
				const url = "https://share.example/article"
				yield* openControls(browser, url)
				yield* play.fire(button("More Site Controls"), "click", { x: 50.1, y: 70.7 })
				yield* publish
				expect(browser.state().menu).toMatchObject({ label: "More Site Controls", x: 50, y: 71 })
				yield* play.expect(Locator.text("Reload Without Cache")).toExist()
				yield* play.keydown("document", "Escape")
				yield* publish
				yield* TestClock.adjust(MENU_EXIT_MS)
				expect(browser.state().menu).toBeNull()
				expect(browser.state().overlay?._tag).toBe("SiteControls")
				yield* play.expect(Locator.text("Reload Without Cache")).toBeAbsent()
				yield* play.expect(controls).toExist()
				yield* play.fire(button("Share…"), "click", { x: 24.7, y: 31.3 })
				yield* publish
				expect(shared).toEqual([{ url, x: 25, y: 31 }])
				expect(browser.state().overlay).toBeNull()
			}),
		"Memory",
		{
			desktop: {
				drawsMenus: true,
				share: (_, url, x, y) => {
					shared.push({ url, x, y })
				},
			},
		},
	)
})

it("keeps screenshot feedback for a full interval after replacing Copy Link feedback", () =>
	withBrowserPlay(({ play, commands }, browser) =>
		Effect.gen(function* () {
			yield* openControls(browser, "https://capture.example/")
			yield* play.click(button("Copy Link"))
			yield* play.expect(button("Copied")).toExist()
			yield* TestClock.adjust(CHECK_MS - 1)
			yield* play.click(button("Screenshot"))
			expect(commands).toContain("CaptureSite")
			yield* play.expect(button("Copy Link")).toExist()
			yield* TestClock.adjust(CHECK_MS - 1)
			yield* play.expect(button("Copied, and Saved to Downloads")).toExist()
			yield* TestClock.adjust(1)
			yield* play.expect(button("Screenshot")).toExist()
			yield* play.expect(controls).toExist()
		}),
	))

it("reveals a partial download without closing and dismisses Downloads on explicit reveal", () => {
	const opened: string[] = []
	const revealed: string[] = []
	return withBrowserPlay(
		({ app, play, memory, commands }, browser) =>
			Effect.gen(function* () {
				const id = memory.downloads.start({
					profile: browser.session().profile,
					url: "https://files.example/report.txt",
				})
				expect(memory.downloads.arrive(id, 4)).toBe(true)
				yield* app.click(button("Downloads"))
				yield* publish
				yield* play.click(Locator.attr("title", "report.txt"))
				yield* publish
				// The partial file still has a .part suffix, so Reveal falls back to its folder.
				expect(commands.at(-1)).toBe("RevealDownload")
				expect(opened).toEqual([expect.stringMatching(/Downloads$/)])
				expect(revealed).toEqual([])
				expect(commands).not.toContain("OpenDownload")
				expect(browser.state().overlay?._tag).toBe("Downloads")
				yield* play.expect(button("Cancel Download")).toExist()
				expect(memory.downloads.arrive(id)).toBe(true)
				yield* publishUntil(
					"the completed download",
					() => browser.state().downloads[0]?.state === "Completed",
				)
				yield* play.click(button(/^Show in (Finder|Folder)$/))
				yield* publish
				expect(revealed).toEqual([expect.stringMatching(/report\.txt$/)])
				expect(browser.state().overlay).toBeNull()

				yield* app.click(button("Downloads"))
				yield* publish
				yield* play.click(Locator.attr("title", "report.txt"))
				yield* publish
				expect(commands).toContain("OpenDownload")
				expect(opened).toHaveLength(2)
				expect(opened[1]).toBe(revealed[0])
				expect(browser.state().overlay).toBeNull()
			}),
		"Memory",
		{
			desktop: {
				openPath: (path) => {
					opened.push(path)
				},
				reveal: (path) => {
					revealed.push(path)
				},
			},
		},
	)
})
