import { waitFor } from "./wait-for.ts"
import { ArchivedTabId } from "@bark/protocol"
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

it("makes the Shortcuts sheet as tall as its list, up to its limit", async () => {
	const { doc, patches } = documentFixture("view=overlay", {
		...testBrowser,
		overlay: { _tag: "Shortcuts" },
	})
	try {
		await waitFor(() => expect(doc.find("Search shortcuts")).toBeDefined())
		const { named, inside } = projected(patches)
		// `max-height: min(640px, 82vh - 24px)` in a 900 high window, and no height of its own.
		const sheet = named("ts-sheet-panel").find((panel) => panel.attrs.label === "Keyboard Shortcuts")
		expect(sheet?.attrs).toMatchObject({ maxHeight: "640", width: "640" })
		expect(sheet?.attrs).not.toHaveProperty("height")
		const list = inside(sheet)?.find((child) => child?.attrs.part === "ts-list")
		expect(list?.attrs).toMatchObject({ shrink: "1", scroll: "1" })
		expect(list?.attrs).not.toHaveProperty("grow")
		// A rule and 8px of air before every group but the first.
		const sections = inside(list)?.filter((child) => child?.attrs.part === "ts-section") ?? []
		const [first, second] = sections
		expect(first?.attrs).not.toHaveProperty("ruleTop")
		expect(second?.attrs).toMatchObject({ ruleTop: "ink-line", "margin-top": "8", "padding-top": "1" })
		const content = inside(first)?.find((child) => child?.attrs.part === "ts-section-content")
		const firstRow = inside(inside(content)?.[0])?.find(
			(child) => child?.attrs.part === "ts-item-control",
		)
		expect(firstRow?.attrs).toMatchObject({ height: "36", justify: "between" })
		// The close button: a round one in the key colour, whose glyph brightens under the pointer.
		const close = named("ts-button").find(
			(button) => button.attrs.label === "Close" && button.attrs.radius === "15",
		)
		expect(close?.attrs).toMatchObject({ width: "30", height: "30", radius: "15", fill: "ink-key" })
		expect(close?.attrs).toMatchObject({ pressScale: "0.96", focusRing: "2 2 ink-muted" })
		expect(inside(close)?.[0]?.attrs).toMatchObject({
			width: "18",
			color: "ink-muted",
			hoverColor: "ink-text",
		})
	} finally {
		doc.dispose()
	}
})

it("shows the Archive's forget button on the highlighted row and its chosen interval as a card", async () => {
	const { doc, patches } = documentFixture("view=overlay", {
		...testBrowser,
		archive: {
			after: "7Days",
			littleAfter: "6Hours",
			tabs: ["first", "second"].map((title) => ({
				title,
				id: ArchivedTabId.make(title),
				url: "https://example.org/" + title,
				favicon: null,
				archivedAt: 0,
				reason: "Archived",
			})),
		},
		overlay: { _tag: "Archive" },
	})
	try {
		await waitFor(() => expect(doc.find("ts-item-control")).toBeDefined())
		const { named, inside } = projected(patches)
		expect(named("ts-sheet-panel").find((panel) => panel.attrs.label === "Archive")?.attrs).toMatchObject(
			{
				maxHeight: "600",
			},
		)
		// The Archive's rows are those with a button of their own: the palette's are drawn too, hidden.
		const actions = (row: Item | undefined) =>
			inside(row)?.find((child) => child?.attrs.part === "ts-item-actions")
		const rows = named("ts-item-control").filter((row) => actions(row) !== undefined)
		const forget = (row: Item | undefined) => inside(actions(row))?.[0]
		expect(rows).toHaveLength(2)
		expect(rows[0]?.attrs.states).toContain("current")
		expect(forget(rows[0])?.attrs).toMatchObject({ label: "Remove from Archive" })
		expect(forget(rows[0])?.attrs).not.toHaveProperty("opacity")
		expect(forget(rows[1])?.attrs).toMatchObject({ opacity: "0", width: "22", radius: "6" })
		// The chosen interval is a card; the others have no fill and brighten under the pointer.
		const choices = named("ts-choiceGroup-choice")
		expect(choices).toHaveLength(5)
		const chosen = choices.filter((choice) => choice.attrs.fill === "ink-card")
		expect(chosen).toHaveLength(1)
		expect(chosen[0]?.attrs).toMatchObject({ height: "26", radius: "7" })
		const other = choices.find((choice) => choice.attrs.fill !== "ink-card")
		expect(other?.attrs).toMatchObject({ color: "ink-muted", hoverGroup: "1" })
		expect(inside(other)?.[0]?.attrs).toMatchObject({ hoverColor: "ink-text" })
		expect(named("ts-stack").find((band) => band.attrs.ruleTop === "ink-line")).toBeDefined()
		// A press on a choice, a row's button or the close button leaves the keyboard in the search field,
		// as a Mac's controls do; the row itself takes it.
		const close = named("ts-button").find((button) => button.attrs.label === "Close")
		for (const part of [forget(rows[0]), ...choices, close])
			expect(part?.attrs).toMatchObject({ holdFocus: "1" })
		expect(rows[0]?.attrs).not.toHaveProperty("holdFocus")
	} finally {
		doc.dispose()
	}
})

it("moves the Archive's forget button with the highlight and the lit choice with the pick", async () => {
	const tab = (title: string) => ({
		title,
		id: ArchivedTabId.make(title),
		url: "https://example.org/" + title,
		favicon: null,
		archivedAt: 0,
		reason: "Archived" as const,
	})
	const browser = (after: "7Days" | "24Hours") => ({
		...testBrowser,
		archive: { after, littleAfter: "6Hours" as const, tabs: [tab("One"), tab("Two")] },
		overlay: { _tag: "Archive" as const },
	})
	const { doc, patches, commands, state } = documentFixture("view=overlay", browser("7Days"))
	try {
		await waitFor(() => expect(doc.find("Search the Archive")).toBeDefined())
		const field = doc.find("Search the Archive")
		if (field === undefined) throw new Error("No field")
		doc.input({ id: field, kind: "keydown", value: "ArrowDown" })
		await waitFor(() => {
			const { named, inside } = projected(patches)
			const actions = (row: Item | undefined) =>
				inside(row)?.find((child) => child?.attrs.part === "ts-item-actions")
			const rows = named("ts-item-control").filter((row) => actions(row) !== undefined)
			const forget = (row: Item | undefined) => inside(actions(row))?.[0]
			expect(rows[1]?.attrs.states).toContain("current")
			expect(forget(rows[1])?.attrs).not.toHaveProperty("opacity")
			expect(forget(rows[0])?.attrs).toMatchObject({ opacity: "0" })
			// A row's button is the pointer's, not a Tab stop.
			expect(forget(rows[0])?.attrs).toMatchObject({ tabindex: "-1" })
		})
		const { named } = projected(patches)
		// Its field takes the arrows but leaves ⌃K and the rest to editing, as any field does.
		const input = named("ts-searchField-input").find((each) => each.attrs.label === "Search the Archive")
		expect(input?.attrs).toMatchObject({ navigate: "1" })
		expect(input?.attrs).not.toHaveProperty("palette")
		const choice = (label: string) =>
			projected(patches)
				.named("ts-choiceGroup-choice")
				.find((each) => projected(patches).inside(each)?.[0]?.text === label)
		// One Tab stop for the group, and the arrows step the pick.
		expect(choice("7 days")?.attrs).toMatchObject({ tabindex: "0" })
		expect(choice("24 hours")?.attrs).toMatchObject({ tabindex: "-1" })
		const picked = doc.find("7 days")
		if (picked === undefined) throw new Error("No choice")
		doc.input({ id: picked, kind: "keydown", value: "ArrowLeft" })
		await waitFor(() => expect(commands).toContainEqual({ _tag: "SetArchiveAfter", after: "24Hours" }))
		state(browser("24Hours"))
		await waitFor(() => {
			expect(choice("24 hours")?.attrs.fill).toBe("ink-card")
			const label = (text: string) => projected(patches).inside(choice(text))?.[0]?.attrs
			expect(label("24 hours")).not.toHaveProperty("hoverColor")
			expect(label("7 days")).toMatchObject({ hoverColor: "ink-text" })
		})
	} finally {
		doc.dispose()
	}
})

it("says the Archive is empty under a rule, in the middle of a sheet no taller than that", async () => {
	const { doc, patches } = documentFixture("view=overlay", { ...testBrowser, overlay: { _tag: "Archive" } })
	try {
		await waitFor(() => expect(doc.find("ts-emptyState")).toBeDefined())
		const { named, inside } = projected(patches)
		const empty = named("ts-emptyState")[0]
		expect(empty?.attrs).toMatchObject({ ruleTop: "ink-line", align: "center", color: "ink-muted" })
		const description = inside(empty)?.find((child) => child?.attrs.part === "ts-emptyState-description")
		expect(inside(description)?.[0]?.attrs).toMatchObject({ wrap: "1", centerText: "1" })
		// With no list of its own, its field is no combobox: the closed palette's list is not its.
		const input = named("ts-searchField-input").find((each) => each.attrs.label === "Search the Archive")
		expect(input?.attrs).not.toHaveProperty("active")
		expect(input?.attrs.role).not.toBe("combobox")
		const sheet = named("ts-sheet-panel").find((panel) => panel.attrs.label === "Archive")
		expect(sheet).toBeDefined()
		expect(sheet?.attrs).not.toHaveProperty("height")
	} finally {
		doc.dispose()
	}
})
