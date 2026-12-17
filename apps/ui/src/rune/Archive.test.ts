/**
 * The Archive as Rune draws it, from the overlay's document: its field searches the archived tabs, a row's
 * button forgets one and a choice sets when Today tabs are archived. The shell's answers are played back as
 * new states. With `BARK_RUNE_CAPTURE` set, each step is rendered offscreen.
 */
import { type ArchivedTab, ArchivedTabId, type BrowserState } from "@bark/protocol"
import { expect, it } from "vitest"
import { testBrowser } from "../test-shell.ts"
import type { Patch } from "./Host.ts"
import { capture } from "./flow.ts"
import { documentFixture } from "./fixture.ts"
import { waitFor } from "./wait-for.ts"

const FIELD = "Search the Archive"

const archived = (site: string, title: string, hoursAgo: number): ArchivedTab => ({
	id: ArchivedTabId.make(site),
	title,
	url: `https://${site}.example/`,
	favicon: null,
	archivedAt: Date.now() - hoursAgo * 3_600_000,
	reason: hoursAgo > 30 ? "Archived" : "Cleared",
})

const browserWith = (tabs: ReadonlyArray<ArchivedTab>, after: BrowserState["archive"]["after"]) => ({
	...testBrowser,
	archive: { after, littleAfter: "6Hours" as const, tabs },
	overlay: { _tag: "Archive" as const },
})

/** What the native process holds after the patches so far. */
const drawn = (patches: readonly string[]) => {
	const items = new Map<number, Patch["put"][number]>()
	for (const line of patches) {
		// SAFETY: the fixture records the patches this host serialized for the native process.
		const patch = JSON.parse(line) as Patch
		for (const id of patch.drop) items.delete(id)
		for (const item of patch.put) items.set(item.id, item)
	}
	return items
}

it("searches the Archive, forgets a tab from it and changes when tabs are archived", async () => {
	const recipes = archived("recipes", "Recipes", 2)
	const weather = archived("weather", "Weather", 5)
	const music = archived("music", "Music", 50)
	const { doc, patches, commands, state } = documentFixture(
		"view=overlay",
		browserWith([recipes, weather, music], "7Days"),
	)
	try {
		await waitFor(() => expect(doc.find(FIELD)).toBeDefined())
		capture("01-archive", drawn(patches))
		const field = doc.find(FIELD)
		if (field === undefined) throw new Error("No field")
		doc.input({ id: field, kind: "input", value: "wea", inputType: "insertText" })
		await waitFor(() => expect(doc.find("Remove from Archive")).toBeDefined())
		capture("02-archive-search", drawn(patches))
		const forget = doc.find("Remove from Archive")
		if (forget === undefined) throw new Error("No forget button")
		doc.input({ id: forget, kind: "click" })
		await waitFor(() => expect(commands).toContainEqual({ _tag: "ForgetArchivedTab", id: "weather" }))
		state(browserWith([recipes, music], "7Days"))
		await waitFor(() => expect(patches.join(" ")).toContain("No matching tabs."))
		capture("03-archive-none-match", drawn(patches))
		const day = doc.find("24 hours")
		if (day === undefined) throw new Error("No choice")
		doc.input({ id: day, kind: "click" })
		await waitFor(() => expect(commands).toContainEqual({ _tag: "SetArchiveAfter", after: "24Hours" }))
		state(browserWith([recipes, music], "24Hours"))
		doc.input({ id: field, kind: "input", value: "", inputType: "deleteContentBackward" })
		await waitFor(() => expect(doc.find("Remove from Archive")).toBeDefined())
		capture("04-archive-after", drawn(patches))
	} finally {
		doc.dispose()
	}
})
