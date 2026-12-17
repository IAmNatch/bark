import type { Browser } from "../../shell/src/browser.ts"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Effect } from "effect"
import { expect, it } from "vitest"
import { publish, publishUntil, withBrowserPlay } from "./test-browser-play.ts"

const button = (name: string) => HtmlLocator.role("button", { name })
const item = (name: string) => HtmlLocator.role("menuitem", { name })
const urls = (browser: Browser["Service"]) => browser.state().tabs.map((tab) => tab.url)

/** A Pinned tab and the Today tabs `names`, with the blank tab a new profile starts on closed. */
const seed = (browser: Browser["Service"], names: ReadonlyArray<string>) =>
	Effect.gen(function* () {
		const blank = browser.state().tabs.map((tab) => tab.id)
		browser.openTab("https://pinned.example/", true, "Pinned")
		for (const name of names) browser.openTab(`https://${name}.example/`, true, "Today")
		for (const id of blank) browser.run({ _tag: "CloseTab", id })
		yield* publishUntil("only the seeded tabs", () => urls(browser).length === names.length + 1)
	})

it("archives the Today tabs below a tab from its menu, and ⇧⌘T brings the last one back", () =>
	withBrowserPlay(({ app, play }, browser) =>
		Effect.gen(function* () {
			yield* seed(browser, ["a", "b", "c", "d", "e"])
			// Today lists the newest first: e (open), d, c, b, a.
			yield* app.fire(button("c.example"), "contextmenu", { x: 40, y: 120 })
			yield* publish
			yield* play.click(item("Archive Tabs Below"))
			yield* publish
			expect(urls(browser)).toEqual([
				"https://pinned.example/",
				"https://e.example/",
				"https://d.example/",
				"https://c.example/",
			])
			browser.runUserAction("ShowArchive", "Ui")
			yield* publish
			expect(browser.state().archive.tabs).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ url: "https://b.example/", reason: "Archived" }),
					expect.objectContaining({ url: "https://a.example/", reason: "Archived" }),
				]),
			)
			browser.runUserAction("ReopenClosedTab", "Ui")
			yield* publishUntil("a tab back", () => urls(browser).length === 5)
		}),
	))

it("leaves Archive Tabs Below out of the last Today tab's menu and a Pinned tab's", () =>
	withBrowserPlay(({ app, play }, browser) =>
		Effect.gen(function* () {
			yield* seed(browser, ["a", "b"])
			for (const name of ["a.example", "pinned.example"]) {
				yield* app.fire(button(name), "contextmenu", { x: 40, y: 120 })
				yield* publish
				yield* play.expect(item("Close Tab")).toExist()
				yield* play.expect(item("Archive Tabs Below")).toBeAbsent()
				browser.run({ _tag: "CloseOverlay" })
				yield* publish
			}
		}),
	))
