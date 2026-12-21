/**
 * Pasting several links into the command bar, as Rune draws it: the row that gathers them, and the Pinned
 * folder Enter makes of them. With `BARK_RUNE_CAPTURE` set, each step is rendered offscreen.
 */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { runeFlow, waitForPatch } from "./flow.ts"

const FIELD = "Search or enter URL"
const LINKS = [
	"https://effect.website/docs",
	"https://github.com/Effect-TS/effect",
	"https://bun.sh/",
	"https://en.wikipedia.org/wiki/Bark_(sound)",
]

it("gathers links pasted at once into one row, and opens them as a Pinned folder", () =>
	runeFlow(({ browser, shell, overlay, action, fill, press, capture }) =>
		Effect.gen(function* () {
			browser.openTab("https://news.example/", true, "Today")
			const label = (text: string) =>
				[...overlay.nodes.values()].some((node) => node.attrs.label?.includes(text) === true)
			action("NewTab")
			yield* waitForPatch(() => expect(label(FIELD)).toBe(true))
			capture("paste-links-0-palette")
			yield* fill(FIELD, LINKS.join(" "))
			yield* waitForPatch(() => expect(label("Open 4 Links in New Folder")).toBe(true))
			capture("paste-links-1-row")
			yield* press(FIELD, "Enter")
			yield* waitForPatch(() => {
				const state = browser.state()
				const folder = state.folders.at(-1)
				expect(state.tabs.filter((tab) => tab.folder === folder?.id).map((tab) => tab.url)).toEqual(
					LINKS,
				)
				expect(state.overlay).toBeNull()
			})
			// The sidebar draws the folder, its name to type over, and the links in it, the first shown.
			const drawn = (text: string) =>
				[...shell.nodes.values()].some(
					(node) => node.attrs.label?.includes(text) === true || node.attrs.value === text,
				)
			yield* waitForPatch(() => {
				expect(drawn("Folder Name")).toBe(true)
				expect(drawn("github.com")).toBe(true)
			})
			capture("paste-links-2-folder")
		}),
	))
