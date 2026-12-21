/**
 * The command bar against the real shell: what a pick teaches it, kept in the profile's `palette.json`,
 * and ⌥⌘⌫ deleting a visited page while the palette stays open.
 */
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import type { SearchEngine } from "@bark/protocol"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { SearchSuggest } from "../../shell/src/search-suggest.ts"
import { PALETTE_EXIT_MS } from "./overlay-exit.ts"
import { publish, publishUntil, withBrowserPlay } from "./test-browser-play.ts"

const address = HtmlLocator.role("combobox", { name: "Search or enter URL" })
const result = (site: string) => HtmlLocator.role("option", { name: new RegExp(site) })
const highlighted = (site: string) =>
	Locator.inside(Locator.attr("aria-selected", "true"), Locator.text(`${site}.example`))

it("ranks the page picked for a text first after a restart, and ⌥⌘⌫ deletes it with the palette open", () =>
	withBrowserPlay(
		({ play }, browser) =>
			Effect.gen(function* () {
				for (const site of ["soup-recipe", "bread-recipe"]) {
					const id = browser.openTab(`https://${site}.example/`, true, "Today")
					yield* publish
					browser.run({ _tag: "CloseTab", id })
					yield* publish
				}
				browser.runUserAction("NewTab", "Ui")
				yield* publish
				yield* play.type(address, "recipe")
				yield* play.expect(result("soup-recipe")).toExist()
				yield* play.click(result("bread-recipe"))
				yield* publish
				yield* TestClock.adjust(PALETTE_EXIT_MS)
				expect(browser.state().overlay).toBeNull()
				// It opened in a tab, which the active tab's page leaves out of the list: closed, it is back.
				const opened = browser.state().activeTabId
				if (opened !== null) browser.run({ _tag: "CloseTab", id: opened })
				yield* publish
			}),
		"Memory",
		{
			afterRestart: ({ play }, browser) =>
				Effect.gen(function* () {
					browser.runUserAction("NewTab", "Ui")
					yield* publish
					yield* play.type(address, "recipe")
					// Learned: the page picked for "recipe" comes first, so Enter opens it.
					yield* play.expect(highlighted("bread-recipe")).toExist()
					yield* play.keydown(address, "Backspace", { alt: true, meta: true })
					yield* publish
					expect(browser.state().overlay?._tag).toBe("Palette")
					yield* play.expect(result("bread-recipe")).toBeAbsent()
					yield* play.expect(result("soup-recipe")).toExist()
					yield* play.expect(address).toHaveValue("recipe")
				}),
		},
	))

/** The texts the shell asked the engine about, answering `amazon.com` for each. */
const recordingSuggest = () => {
	const asked: Array<string> = []
	const layer = Layer.succeed(SearchSuggest, {
		suggest: (_engine: SearchEngine, text: string) =>
			Effect.sync(() => {
				asked.push(text)
				return ["amazon.com"]
			}),
	})
	return { asked, layer }
}

it("asks the engine once typing settles, and never from the Private profile", () => {
	const { asked, layer } = recordingSuggest()
	return withBrowserPlay(
		(_, browser) =>
			Effect.gen(function* () {
				browser.run({ _tag: "SetSearchSuggestions", mode: "On" })
				browser.runUserAction("NewTab", "Ui")
				yield* publish
				// What the palette asks on each key, sent to the shell as the field changes.
				for (const text of ["a", "am", "ama", "amaz"]) {
					browser.run({ _tag: "SuggestSearches", text })
					yield* TestClock.adjust("50 millis")
				}
				expect(asked).toEqual([])
				yield* TestClock.adjust("200 millis")
				yield* publish
				expect(asked).toEqual(["amaz"])
				browser.run({ _tag: "CloseOverlay" })
				// A new Private profile opens on the palette.
				browser.runUserAction("NewPrivateProfile", "Ui")
				yield* publishUntil("the Private profile's palette", () => {
					const state = browser.state()
					return (
						state.profiles.find(({ id }) => id === state.activeProfileId)?.private === true &&
						state.overlay?._tag === "Palette"
					)
				})
				browser.run({ _tag: "SuggestSearches", text: "private words" })
				yield* TestClock.adjust("1 second")
				yield* publish
				expect(asked).toEqual(["amaz"])
			}),
		"Memory",
		{ services: { searchSuggest: layer } },
	)
})

it("drops an ask still waiting when the text turns private, is cleared, or the palette closes", () => {
	const { asked, layer } = recordingSuggest()
	return withBrowserPlay(
		(_, browser) =>
			Effect.gen(function* () {
				browser.run({ _tag: "SetSearchSuggestions", mode: "On" })
				browser.runUserAction("NewTab", "Ui")
				yield* publish
				// What the palette sends for a text it may not send on: an empty one.
				for (const [first, then] of [
					["4111 1111 111", ""],
					["intranet", ""],
					["secret project", ""],
				] as const) {
					browser.run({ _tag: "SuggestSearches", text: first })
					yield* TestClock.adjust("50 millis")
					browser.run({ _tag: "SuggestSearches", text: then })
					yield* TestClock.adjust("1 second")
					yield* publish
				}
				expect(asked).toEqual([])
				browser.run({ _tag: "SuggestSearches", text: "secret project" })
				yield* TestClock.adjust("50 millis")
				browser.run({ _tag: "CloseOverlay" })
				yield* TestClock.adjust("1 second")
				yield* publish
				expect(asked).toEqual([])
			}),
		"Memory",
		{ services: { searchSuggest: layer } },
	)
})

it("opens links pasted at once as Pinned tabs in a new folder, the first shown and the folder's name edited", () =>
	withBrowserPlay(({ app, play }, browser) =>
		Effect.gen(function* () {
			browser.openTab("https://already.example/", true, "Today")
			yield* publish
			browser.runUserAction("NewTab", "Ui")
			yield* publish
			// As a list copied one a line lands in the one-line field: its lines run together.
			yield* play.type(
				address,
				"https://effect.website/docs https://github.com/Effect-TS/effect, https://effect.website/docs (https://bun.sh/)",
			)
			yield* play.expect(HtmlLocator.role("option", { name: /Open 3 Links in New Folder/ })).toExist()
			yield* play.keydown(address, "Enter")
			yield* publish
			yield* TestClock.adjust(PALETTE_EXIT_MS)
			const state = browser.state()
			expect(state.overlay).toBeNull()
			const folder = state.folders.at(-1)
			expect(folder).toMatchObject({ parent: null, collapsed: false })
			const inFolder = state.tabs.filter((tab) => tab.folder === folder?.id)
			expect(inFolder.map((tab) => tab.url)).toEqual([
				"https://effect.website/docs",
				"https://github.com/Effect-TS/effect",
				"https://bun.sh/",
			])
			expect(inFolder.every((tab) => tab.zone === "Pinned")).toBe(true)
			expect(state.activeTabId).toBe(inFolder[0]?.id)
			// The new folder's name is selected to type over, as New Folder's is.
			yield* app.expect(Locator.attr("aria-label", "Folder Name")).toExist()
		}),
	))

it("leaves a single pasted link to the address row", () =>
	withBrowserPlay(({ play }, browser) =>
		Effect.gen(function* () {
			browser.runUserAction("NewTab", "Ui")
			yield* publish
			yield* play.type(address, "https://effect.website/docs")
			yield* play.expect(HtmlLocator.role("option", { name: /Links in New Folder/ })).toBeAbsent()
		}),
	))
