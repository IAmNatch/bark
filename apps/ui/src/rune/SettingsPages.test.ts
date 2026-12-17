import { waitFor } from "./wait-for.ts"
import { expect, it } from "vitest"
import { testBrowser } from "../test-shell.ts"
import type { Patch } from "./Host.ts"
import { documentFixture } from "./fixture.ts"

type Item = Patch["put"][number]

/** What the native process holds after these patches. */
function projected(patches: readonly string[]) {
	const items = new Map<number, Item>()
	for (const line of patches) {
		// SAFETY: the fixture records the patches this host serialized for the native process.
		const patch = JSON.parse(line) as Patch
		for (const id of patch.drop) items.delete(id)
		for (const item of patch.put) items.set(item.id, item)
	}
	const all = [...items.values()]
	const named = (name: string) =>
		all.filter(
			(item) =>
				item.attrs.part === name ||
				[item.attrs.class, item.attrs.states].join(" ").split(" ").includes(name),
		)
	const inside = (item: Item | undefined) => item?.children.map((id) => items.get(id))
	return { named, inside }
}

const settings = (section: "Extensions" | "Privacy" | "About") =>
	documentFixture("view=overlay", { ...testBrowser, overlay: { _tag: "Settings", section } })

it("lays the Bark Store out as the `.mod-*` rules do", async () => {
	const { doc, patches } = settings("Extensions")
	try {
		await waitFor(() => expect(doc.find("mod-listing")).toBeDefined())
		const { named, inside } = projected(patches)
		// `repeat(auto-fit, minmax(224px, 1fr))` in the 616 points a 1440 wide window leaves the rows.
		expect(named("mod-catalog")[0]?.attrs).toMatchObject({ columns: "2", gap: "8" })
		const listing = named("mod-listing")[0]
		expect(listing?.attrs).toMatchObject({
			axis: "row",
			align: "flex-start",
			radius: "12",
			fill: "ink-key",
			hoverFill: "ink-hover",
			pressFill: "ink-pressed",
			"padding-top": "10",
			"padding-right": "11",
			"padding-bottom": "9",
			"padding-left": "13",
		})
		expect(listing?.attrs).not.toHaveProperty("height")
		// The round action turns to the accent, and its plus to the palette, while the pointer is on the listing.
		const action = named("mod-listing-action")[0]
		expect(action?.attrs).toMatchObject({ width: "23", radius: "11.5", groupFill: "ink-accent" })
		expect(inside(action)?.[0]?.attrs).toMatchObject({ width: "15", hoverColor: "ink-palette" })
		// The search field has no margin above it, where the field it is has 14.
		expect(named("mod-search")[0]?.attrs).toMatchObject({ "margin-top": "0", "margin-bottom": "17" })
		expect(named("mod-tabs")[0]?.attrs).toMatchObject({ justify: "between", flexWrap: "1" })
	} finally {
		doc.dispose()
	}
})

it("keeps the clear button at the far end of its line, alone or beside what it will clear", async () => {
	const { doc, patches } = settings("Privacy")
	try {
		await waitFor(() => expect(doc.find("clear-foot")).toBeDefined())
		expect(projected(patches).named("clear-foot")[0]?.attrs).toMatchObject({ justify: "end" })
		doc.input({ kind: "click", id: doc.find("Clear browsing data…")! })
		await waitFor(() => expect(doc.find("settings-confirm")).toBeDefined())
		const { named, inside } = projected(patches)
		const foot = named("clear-foot")[0]
		expect(foot?.attrs).toMatchObject({ justify: "between", align: "center", gap: "12" })
		// The summary gives way to the two buttons and wraps.
		expect(inside(foot)?.[0]?.attrs).toMatchObject({ shrink: "1" })
	} finally {
		doc.dispose()
	}
})

it("draws the About mark white on a cedar tile", async () => {
	const { doc, patches } = settings("About")
	try {
		await waitFor(() => expect(doc.find("settings-about-mark")).toBeDefined())
		const { named, inside } = projected(patches)
		const mark = named("settings-about-mark")[0]
		expect(mark?.attrs).toMatchObject({ width: "48", height: "48", radius: "12", fill: "cedar" })
		expect(inside(mark)?.[0]?.attrs).toMatchObject({ width: "34", height: "34", color: "#ffffff" })
		expect(named("settings-about")[0]?.attrs).toMatchObject({
			axis: "row",
			gap: "14",
			"margin-bottom": "20",
		})
		expect(named("settings-about-name")[0]?.attrs).toMatchObject({ size: "16", weight: "650" })
	} finally {
		doc.dispose()
	}
})

it("keeps the ink a part's own recipe names, also when it is the one handed down to it", async () => {
	const { doc, patches } = settings("Extensions")
	try {
		await waitFor(() => expect(doc.find("mod-section-line")).toBeDefined())
		const { named, inside } = projected(patches)
		const ink = (item: Item | undefined) =>
			inside(item)?.find((child) => child?.tag === "text")?.attrs.color
		// `.mod-section-line` is muted. Its heading names the text colour, which is the sheet's own too:
		// it is the heading's choice, and does not give way to the line's.
		const line = named("mod-section-line")[0]
		expect(line?.attrs.color).toBe("ink-muted")
		const [heading, note] = inside(line) ?? []
		expect(heading?.attrs).toMatchObject({ part: "settings-group-title", color: "ink-text" })
		expect(ink(heading)).toBe("ink-text")
		// What names no ink of its own still takes the line's.
		expect(ink(note)).toBe("ink-muted")
		// `.settings-store-field` is muted for its glyph, and what is typed in it is not.
		const field = named("settings-store-field")[0]
		expect(field?.attrs.color).toBe("ink-muted")
		expect(inside(field)?.find((child) => child?.tag === "input")?.attrs.color).toBe("ink-text")
	} finally {
		doc.dispose()
	}
})
