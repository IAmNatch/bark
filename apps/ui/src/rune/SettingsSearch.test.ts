/**
 * The search over the sections of Settings, as Rune draws it. With `BARK_RUNE_CAPTURE` set, each step is
 * rendered offscreen.
 */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { runeFlow, waitForPatch } from "./flow.ts"

it("puts the settings a search finds in the navigation, and shows the section of the first", () =>
	runeFlow(({ overlay, action, control, fill, capture }) =>
		Effect.gen(function* () {
			const drawn = (text: string) => [...overlay.nodes.values()].some((node) => node.text === text)
			action("ShowSettings")
			yield* control("Appearance")
			capture("settings-search-0-sections")
			yield* fill("Search settings", "archive")
			yield* control("Archive Little Arcs after")
			yield* waitForPatch(() => expect(overlay.doc.find("Appearance")).toBeUndefined())
			// The row is below the fold: the page scrolls to it.
			yield* waitForPatch(() => expect(overlay.controls.join("\n")).toContain('"scroll"'))
			capture("settings-search-1-found")
			yield* fill("Search settings", "nothing like it")
			yield* waitForPatch(() => expect(drawn("No settings match.")).toBe(true))
			capture("settings-search-2-none")
			// Icons alone in a narrow window leave no room to type in.
			const input = overlay.doc.find("Search settings")!
			const field = [...overlay.nodes.values()].find((node) => node.children.includes(input))!
			const hidden = () => overlay.nodes.get(field.id)?.attrs.hidden === "1"
			expect(hidden()).toBe(false)
			overlay.doc.resize({ width: 640, height: 480 })
			yield* waitForPatch(() => expect(hidden()).toBe(true))
		}),
	))
