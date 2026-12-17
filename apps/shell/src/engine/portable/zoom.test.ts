import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { withBrowser } from "./test-browser.ts"
import { makeSiteZooms, siteZoomFile } from "../../content/zoom.ts"

const inFolder = (check: (file: string) => void) => {
	const root = mkdtempSync(join(tmpdir(), "bark-zoom-"))
	try {
		check(siteZoomFile(root))
	} finally {
		rmSync(root, { recursive: true, force: true })
	}
}

describe("A site's zoom", () => {
	it("is its host's in one profile, whatever the page, and nothing else's", () => {
		const work = makeSiteZooms(undefined).open("work", true)
		expect(work.set("https://a.example/one", 1.25)).toBe(true)
		expect(work.set("https://a.example/two", 1.25)).toBe(false)
		expect(work.of("http://a.example:8080/three?q#f")).toBe(1.25)
		expect(work.of("https://b.example/")).toBe(1)
		// A page that is no site's keeps no size here: its view keeps its own.
		expect(work.set("about:blank", 2)).toBe(false)
		expect(work.set("file:///tmp/a.html", 2)).toBe(false)
		expect(work.of("about:blank")).toBeUndefined()
		expect([work.site("https://a.example/x"), work.site("file:///tmp/a.html")]).toEqual([
			"a.example",
			undefined,
		])
	})

	it("outlives the browser for a profile that does, and not for one that ends with its session", () =>
		inFolder((file) => {
			const first = makeSiteZooms(file)
			first.open("work", true).set("https://a.example/", 1.5)
			first.open("private", false).set("https://a.example/", 2)
			expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ work: { "a.example": 1.5 } })
			const second = makeSiteZooms(file)
			expect(second.open("work", true).of("https://a.example/")).toBe(1.5)
			expect(second.open("home", true).of("https://a.example/")).toBe(1)
			expect(second.open("private", false).of("https://a.example/")).toBe(1)
			// Back at its natural size, the site is not kept at all.
			second.open("work", true).set("https://a.example/", 1)
			expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({})
		}))

	it("is forgotten with a session that kept nothing, and read as none from a file that is not its own", () =>
		inFolder((file) => {
			writeFileSync(file, "{ not json")
			const zooms = makeSiteZooms(file)
			const first = zooms.open("private", false)
			first.set("https://a.example/", 2)
			zooms.close("private")
			expect(zooms.open("private", false).of("https://a.example/")).toBe(1)
			expect(zooms.open("work", true).of("https://a.example/")).toBe(1)
		}))

	it("is one map for a profile whose sessions in two engines are open at once, until the last closes", () =>
		inFolder((file) => {
			const zooms = makeSiteZooms(file)
			// Chromium's session of the private profile, then WebKit's beside it.
			const chromium = zooms.open("private", false)
			chromium.set("https://a.example/", 2)
			const webKit = zooms.open("private", false)
			expect(webKit.of("https://a.example/")).toBe(2)
			webKit.set("https://b.example/", 1.5)
			expect(chromium.of("https://b.example/")).toBe(1.5)
			zooms.close("private")
			expect(chromium.of("https://a.example/")).toBe(2)
			zooms.close("private")
			expect(zooms.open("private", false).of("https://a.example/")).toBe(1)
			// A profile that lasts is written once for both, with what either set.
			zooms.open("work", true).set("https://a.example/", 1.25)
			zooms.open("work", true).set("https://b.example/", 0.9)
			expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
				work: { "a.example": 1.25, "b.example": 0.9 },
			})
			// Clearing a site removes its saved zoom and notifies subscribers.
			const events: Array<readonly [string, string | undefined]> = []
			const stop = zooms.subscribe((profile, site) => events.push([profile, site]))
			zooms.clear("work", "https://a.example")
			expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ work: { "b.example": 0.9 } })
			zooms.clear("work")
			expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({})
			stop()
			expect(events).toEqual([
				["work", "a.example"],
				["work", undefined],
			])
		}))

	it("propagates zoom changes live between open tabs on different engines and resets on site clear", () =>
		withBrowser(
			(browser) =>
				Effect.gen(function* () {
					// Open one tab in Chromium and another on the same host in WebKit (manually toggled on tab 2).
					const first = browser.openTab("https://a.example/one", true, "Today")
					const second = browser.openTab("https://a.example/two", true, "Today")
					const one = browser.contentsOf(first)!
					const two = browser.contentsOf(second)!
					while (one.url() === "" || two.url() === "") yield* Effect.sleep(1)
					// Switch second tab to WebKit and wait deterministically for the replacement page to load.
					browser.runUserAction("OpenInOtherEngine", "Ui")
					while (
						browser.contentsOf(second) === two ||
						(browser.contentsOf(second)?.url() ?? "") === ""
					)
						yield* Effect.sleep(1)
					const webKitPage = browser.contentsOf(second)!
					expect(webKitPage).not.toBe(two)
					// Zooming the WebKit tab resizes the open Chromium tab on the same host immediately.
					webKitPage.setZoom(1.5)
					expect(one.zoom()).toBe(1.5)
					expect(webKitPage.zoom()).toBe(1.5)
					// Clearing site data for the origin resets zoom on both engines' open tabs.
					yield* browser.session().clearData("https://a.example")
					expect(one.zoom()).toBe(1)
					expect(webKitPage.zoom()).toBe(1)
				}),
			{ engines: ["Chromium", "WebKit"] },
		))

	it("follows a tab from site to site, and reaches the site's other tabs", () =>
		withBrowser((browser, memory) =>
			Effect.gen(function* () {
				const first = browser.openTab("https://a.example/", true, "Today")
				const second = browser.openTab("https://a.example/other", true, "Today")
				const one = browser.contentsOf(first)!
				const two = browser.contentsOf(second)!
				yield* Effect.yieldNow
				browser.runUserAction("ZoomIn", "Ui")
				const zoom = two.zoom()
				expect(zoom).toBeGreaterThan(1)
				expect(one.zoom()).toBe(zoom)
				expect(memory.commands.filter((each) => each.op === "zoom")).toEqual([
					{ op: "zoom", id: two.id, value: zoom },
					{ op: "zoom", id: one.id, value: zoom },
				])
				expect(browser.state().site?.zoom).toBe(Math.round(zoom * 100))
				yield* two.loadAndWait("https://b.example/")
				expect(two.zoom()).toBe(1)
				expect(memory.commands.at(-1)).toEqual({ op: "zoom", id: two.id, value: 1 })
				yield* two.loadAndWait("https://a.example/back")
				expect(two.zoom()).toBe(zoom)
				// A new tab of the site opens at the site's size.
				const third = browser.contentsOf(browser.openTab("https://a.example/new", true, "Today"))!
				yield* Effect.yieldNow
				while (third.url() === "") yield* Effect.sleep(1)
				expect(third.zoom()).toBe(zoom)
			}),
		))

	it("leaves a page that is no site's at its own size, whatever a site is made", () =>
		withBrowser((browser, memory) =>
			Effect.gen(function* () {
				const file = browser.contentsOf(browser.openTab("file:///tmp/a.html", true, "Today"))!
				const other = browser.contentsOf(browser.openTab("https://b.example/", true, "Today"))!
				const site = browser.contentsOf(browser.openTab("https://a.example/", true, "Today"))!
				while (file.url() === "" || other.url() === "" || site.url() === "") yield* Effect.sleep(1)
				file.setZoom(1.5)
				const sent = memory.commands.length
				site.setZoom(1.25)
				// Only the page of the site made another size is sent one.
				expect(memory.commands.slice(sent).filter((each) => each.op === "zoom")).toEqual([
					{ op: "zoom", id: site.id, value: 1.25 },
				])
				expect([file.zoom(), other.zoom()]).toEqual([1.5, 1])
				// Loaded again, it is as large as it was made.
				yield* file.loadAndWait("file:///tmp/a.html")
				expect(file.zoom()).toBe(1.5)
				// And a site it goes to is the site's size, and a page it comes back to its own again.
				yield* file.loadAndWait("https://a.example/next")
				expect(file.zoom()).toBe(1.25)
				yield* file.loadAndWait("file:///tmp/b.html")
				expect(file.zoom()).toBe(1.5)
			}),
		))
})
