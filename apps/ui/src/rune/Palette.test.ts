import { capture } from "./flow.ts"
import { waitFor } from "./wait-for.ts"
import { expect, it } from "vitest"
import { testBrowser } from "../test-shell.ts"
import type { Patch } from "./Host.ts"
import { documentFixture, sidebar } from "./fixture.ts"

type Item = Patch["put"][number]

/** What the native process holds after these patches, and each part's parent. */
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
	const inside = (item: Item | undefined, tag: string) =>
		item?.children.map((id) => items.get(id)).find((child) => child?.tag === tag)
	return { items, all, named, inside }
}

it("lays the palette out as its parts say", async () => {
	const { doc, patches } = documentFixture("view=overlay", {
		...sidebar(3),
		overlay: { _tag: "Palette", mode: "NewTab" },
	})
	try {
		await waitFor(() => expect(doc.find("ts-item-shortcut")).toBeDefined())
		const { items, all, named, inside } = projected(patches)
		capture("command-palette", items)
		expect(all.filter((item) => item.attrs.material !== undefined)).toEqual([named("ts-sheet-panel")[0]])
		expect(named("ts-sheet-backdrop")[0]?.attrs).toMatchObject({ fill: "scrim" })
		// 640 wide in the middle of a 1440 by 900 window, 18vh down, with no padding of its own.
		const sheet = named("ts-sheet-panel")[0]?.attrs
		expect(sheet).toMatchObject({
			width: "640",
			left: "400",
			top: "162",
			radius: "18",
			maxHeight: "520",
			material: "glass",
		})
		expect(sheet).not.toHaveProperty("padding-left")
		expect(named("ts-searchField")[0]?.attrs).toMatchObject({
			height: "52",
			gap: "12",
			"padding-left": "16",
			"padding-right": "16",
		})
		expect(inside(named("ts-searchField-box")[0], "input")?.attrs).toMatchObject({
			size: "17",
			weight: "400",
			caret: "ink-accent",
			selection: "ink-accent",
			selectionInk: "ink-palette",
			placeholderInk: "ink-muted",
		})
		// The rule is drawn inside the box, so the web's 2px of padding under it is 3 here.
		expect(named("ts-list")[0]?.attrs).toMatchObject({
			ruleTop: "ink-line",
			scrollMargin: "8",
			"padding-top": "3",
			"padding-left": "8",
			"padding-bottom": "8",
		})
		expect(named("ts-section-title")[0]?.attrs).toMatchObject({
			"padding-top": "10",
			"padding-left": "10",
			"padding-bottom": "4",
		})
		const [lit, plain] = named("ts-item-control")
		expect(lit?.attrs).toMatchObject({
			part: "ts-item-control",
			states: "current",
			height: "40",
			radius: "9",
			fill: "ink-accent+ink-palette@0.16",
			ring: "ink-accent@0.15",
		})
		expect(plain?.attrs.fill).toBeUndefined()
		// The title keeps 62% of the row inside its padding and the list's; the detail takes the rest.
		const title = lit?.children
			.map((id) => named("ts-item-title").find((item) => item.id === id))
			.find(Boolean)
		expect(Number(title?.attrs.maxWidth)).toBeCloseTo((640 - 36) * 0.62)
		const hints = named("ts-item-trailing").map((item) => item.attrs)
		expect(hints[0]).toMatchObject({ color: "ink-text", size: "12", axis: "row" })
		expect(hints[1]).toMatchObject({ color: "ink-muted", size: "12" })
		// The lit row's hint is lit too, over the muted tone its words were given.
		expect(inside(named("ts-item-trailing")[0], "span")?.attrs.color).toBe("ink-text")
		expect(inside(named("ts-item-shortcut")[0], "kbd")?.attrs).toMatchObject({
			height: "22",
			minWidth: "22",
			radius: "6",
			fill: "ink-text@0.04",
			ring: "ink-line",
			lip: "ink-line",
		})
	} finally {
		doc.dispose()
	}
})

it("moves the palette highlight across rows only when the pointer moves", async () => {
	const { doc, patches } = documentFixture("view=overlay", {
		...sidebar(4),
		overlay: { _tag: "Palette", mode: "NewTab" },
	})
	try {
		const rows = () => projected(patches).named("ts-item-control")
		await waitFor(() => expect(rows().length).toBeGreaterThan(2))
		const current = () => rows().findIndex((row) => row.attrs.states === "current")
		const enter = (index: number, y: number) => {
			const row = rows()[index]!
			expect(row.attrs.role).toBe("option")
			return doc.input({ id: row.id, kind: "pointerenter", x: 520, y })
		}
		expect(current()).toBe(0)
		enter(1, 300)
		await waitFor(() => expect(current()).toBe(1))
		enter(2, 340)
		await waitFor(() => expect(current()).toBe(2))
		// A keyboard scroll can bring another result under a stationary pointer.
		expect(enter(1, 340)).toBe(false)
		expect(current()).toBe(2)
		enter(1, 300)
		await waitFor(() => expect(current()).toBe(1))
	} finally {
		doc.dispose()
	}
})

it("hangs the plus menu over the plus and keeps it inside the window", async () => {
	const anchored = (x: number) => ({
		...testBrowser,
		overlay: { _tag: "NewMenu" as const, anchor: { x, y: 600, width: 28, height: 28 } },
	})
	const { doc, state, patches } = documentFixture("view=overlay", anchored(300))
	const menu = () => projected(patches).named("new-menu")[0]?.attrs
	try {
		await waitFor(() => expect(doc.find("new-menu")).toBeDefined())
		// Eight rows of 38 and two rules of 11 in 6 of padding; its bottom 12 above the plus.
		expect(menu()).toMatchObject({
			width: "248",
			height: "338",
			top: "250",
			left: "88",
			radius: "14",
			material: "glass",
			appearance: "dark",
			materialFallback: "new-menu",
			shadow: "new-menu",
			color: "#fbf3ee",
			arrow: "220 331",
		})
		const { named } = projected(patches)
		expect(named("new-menu-rule")[0]?.attrs).toMatchObject({ height: "1", fill: "#ffffff1f" })
		// A shortcut is plain glyphs here, not the key caps other surfaces draw.
		const shortcut = named("new-menu-shortcut")[0]?.attrs
		expect(shortcut).toMatchObject({ color: "#fbf3eee6", weight: "500", gap: "3" })
		expect(shortcut).not.toHaveProperty("fill")
		expect(named("new-menu-row")[0]?.attrs).toMatchObject({ height: "38", press: "new-menu-press" })
		expect(named("new-menu-row")[0]?.attrs).not.toHaveProperty("hover")
		doc.input({ id: 0, kind: "keydown", value: "ArrowDown" })
		const lit = () =>
			projected(patches)
				.named("new-menu-row")
				.find((item) => item.attrs.class?.includes("highlighted"))?.attrs
		await waitFor(() => expect(lit()).toMatchObject({ label: "New Profile", fill: "new-menu-hover" }))
		// A plus at either edge: the menu stops 8 inside the window and the arrow stays over the plus.
		state(anchored(4))
		await waitFor(() => expect(menu()).toMatchObject({ left: "8", arrow: "4 331" }))
		state(anchored(1400))
		await waitFor(() => expect(menu()).toMatchObject({ left: "1184", arrow: "224 331" }))
	} finally {
		doc.dispose()
	}
})

it("uses a command's frame height while mounted and drops it on return to search", async () => {
	const browser = sidebar(3)
	const { doc, state, patches } = documentFixture("view=overlay", {
		...browser,
		mods: [
			{
				manifest: {
					manifestVersion: 1,
					id: "test.mod",
					name: "Test",
					ui: { source: "void 0", commands: [{ id: "run", title: "Run", height: 120 }] },
				},
				enabled: true,
				rows: [],
				status: "Ready",
			},
		],
		overlay: { _tag: "Palette", mode: "NewTab", mod: { id: "test.mod", command: "run" } },
	})
	const panel = () => projected(patches).named("ts-sheet-panel")[0]?.attrs
	try {
		await waitFor(() => expect(panel()).toMatchObject({ width: "600", height: "168" }))
		state({ ...browser, overlay: { _tag: "Palette", mode: "NewTab" } })
		await waitFor(() => expect(panel()).toMatchObject({ width: "640", maxHeight: "520" }))
		expect(panel()?.height).toBeUndefined()
	} finally {
		doc.dispose()
	}
})
