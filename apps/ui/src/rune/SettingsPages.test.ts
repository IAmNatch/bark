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

it("lays the Bark Store out as its catalog rules do", async () => {
	const { doc, patches } = settings("Extensions")
	try {
		await waitFor(() => expect(doc.find("ts-grid")).toBeDefined())
		const { named, inside } = projected(patches)
		// `repeat(auto-fit, minmax(224px, 1fr))` in the 616 points a 1440 wide window leaves the rows.
		const grid = named("ts-grid")[0]
		expect(grid?.attrs).toMatchObject({ columns: "2", gap: "8" })
		const listing = inside(inside(grid)?.[0])?.[0]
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
		const action = named("ts-item-trailing").find((each) => each.attrs.radius === "11.5")
		expect(action?.attrs).toMatchObject({ width: "23", radius: "11.5", groupFill: "ink-accent" })
		expect(inside(action)?.[0]?.attrs).toMatchObject({ width: "15", hoverColor: "ink-palette" })
		// The search field has no margin above it, where the field it is has 14.
		const searchBar = named("ts-stack").find((each) => each.attrs["margin-bottom"] === "17")
		expect(searchBar?.attrs).toMatchObject({ "margin-top": "0", "margin-bottom": "17" })
		const tabs = named("ts-stack").find((each) => each.attrs["margin-bottom"] === "14")
		expect(tabs?.attrs).toMatchObject({ justify: "between", flexWrap: "1" })
	} finally {
		doc.dispose()
	}
})

it("keeps the clear button at the far end of its line, alone or beside what it will clear", async () => {
	const { doc, patches } = settings("Privacy")
	try {
		await waitFor(() => expect(doc.find("Clear browsing data…")).toBeDefined())
		const foot = () =>
			projected(patches)
				.named("ts-stack")
				.find((each) => each.attrs["margin-top"] === "14")
		expect(foot()?.attrs).toMatchObject({ justify: "end" })
		doc.input({ kind: "click", id: doc.find("Clear browsing data…")! })
		await waitFor(() => expect(doc.find("Cancel")).toBeDefined())
		const { inside } = projected(patches)
		const current = foot()
		expect(current?.attrs).toMatchObject({ justify: "between", align: "center", gap: "12" })
		// The summary gives way to the two buttons and wraps.
		expect(inside(current)?.[0]?.attrs).toMatchObject({ shrink: "1" })
	} finally {
		doc.dispose()
	}
})

it("draws the About mark white on a cedar tile", async () => {
	const { doc, patches } = settings("About")
	try {
		await waitFor(() => expect(doc.find("ts-stack-barkMark")).toBeDefined())
		const { named, inside } = projected(patches)
		const mark = named("ts-stack-barkMark").find((each) => each.attrs.fill === "cedar")
		expect(mark?.attrs).toMatchObject({ width: "48", height: "48", radius: "12", fill: "cedar" })
		expect(inside(mark)?.[0]?.attrs).toMatchObject({ width: "34", height: "34", color: "#ffffff" })
		expect(named("ts-stack").find((each) => each.attrs["margin-bottom"] === "20")?.attrs).toMatchObject({
			axis: "row",
			gap: "14",
			"margin-bottom": "20",
		})
		expect(named("ts-heading").at(-1)?.attrs).toMatchObject({ size: "16", weight: "650" })
	} finally {
		doc.dispose()
	}
})

it("keeps the ink a part's own recipe names, also when it is the one handed down to it", async () => {
	const { doc, patches } = settings("Extensions")
	try {
		await waitFor(() => expect(doc.find("ts-heading")).toBeDefined())
		const { named, inside } = projected(patches)
		const ink = (item: Item | undefined) =>
			inside(item)?.find((child) => child?.tag === "text")?.attrs.color
		// The section line is muted. Its heading names the text colour, which is the sheet's own too:
		// it is the heading's choice, and does not give way to the line's.
		const line = named("ts-stack").find((each) => each.attrs["margin-bottom"] === "8")
		expect(line?.attrs.color).toBe("ink-muted")
		const [heading, note] = inside(line) ?? []
		expect(heading?.attrs).toMatchObject({ part: "ts-heading", color: "ink-text" })
		expect(ink(heading)).toBe("ink-text")
		// What names no ink of its own still takes the line's.
		expect(ink(note)).toBe("ink-muted")
		// The search bar is muted for its glyph, and what is typed in it is not.
		const field = named("ts-stack").find((each) => each.attrs["margin-bottom"] === "17")
		expect(field?.attrs.color).toBe("ink-muted")
		const input = named("ts-textField-input").find((each) => each.attrs.label === "Search Bark Store")
		expect(input?.attrs.color).toBe("ink-text")
	} finally {
		doc.dispose()
	}
})
