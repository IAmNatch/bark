import { waitFor } from "./wait-for.ts"
import { type BrowserState, MenuId, PromptId } from "@bark/protocol"
import { expect, it } from "vitest"
import { testBrowser } from "../test-shell.ts"
import { capture } from "./flow.ts"
import { documentFixture, sidebar } from "./fixture.ts"
import type { Patch } from "./Host.ts"
import { hungBox } from "./Popovers.ts"

const WINDOW = { width: 1440, height: 900 }

function projected(patches: readonly string[]) {
	const items = new Map<number, Patch["put"][number]>()
	for (const line of patches) {
		// SAFETY: every line the document writes for its surface is one encoded `Patch`.
		const patch = JSON.parse(line) as Patch
		for (const id of patch.drop) items.delete(id)
		for (const item of patch.put) items.set(item.id, item)
	}
	return items
}

const site: NonNullable<BrowserState["site"]> = {
	origin: "https://example.org",
	permissions: {
		Camera: "Allow",
		Microphone: "Ask",
		Location: "Block",
		Notifications: "Ask",
		Apps: "Ask",
		LocalNetwork: "Ask",
	},
	muted: false,
	darkMode: false,
	darkModeSetting: "Auto",
	zoom: 100,
	boostHost: "example.org",
	boost: null,
}

it("hangs a panel centred under its point, 8 inside the window and its arrow still on the point", () => {
	expect(hungBox(700, 60, 304, WINDOW)).toEqual({ left: 548, top: 77, maxHeight: 811, arrow: 152 })
	// Too near a side, the panel stops 8 short of it and the arrow moves along its top edge.
	expect(hungBox(30, 60, 304, WINDOW)).toMatchObject({ left: 8, arrow: 22 })
	expect(hungBox(1420, 60, 304, WINDOW)).toMatchObject({ left: 1128, arrow: 292 })
	// It leaves 12 at the window's foot, however little that is.
	expect(hungBox(700, 890, 304, WINDOW).maxHeight).toBe(1)
})

it("lets the site controls be as tall as their sections, scrolling them in a short window", async () => {
	const anchor = { x: 1400, y: 50, width: 28, height: 28 }
	const { doc, patches } = documentFixture("view=overlay", {
		...sidebar(1),
		overlay: { _tag: "SiteControls", anchor },
		site,
	})
	try {
		await waitFor(() => expect(doc.find("site-popover")).toBeDefined())
		const items = projected(patches)
		capture("site-controls-mac", items)
		const panel = items.get(doc.find("site-popover")!)!.attrs
		// No height of its own: fewer rows make a shorter panel, and the window only limits it.
		expect(panel.height).toBeUndefined()
		expect(panel).toMatchObject({
			left: "1128",
			top: "84",
			width: "304",
			maxHeight: "804",
			material: "glass",
			materialToken: "floating",
			materialFallback: "sheet",
			fillEnd: "sheet-end",
			shadow: "site",
		})
		const glass = [...items.values()].filter(
			({ attrs }) => attrs.hidden === undefined && attrs.material !== undefined,
		)
		expect(glass.map((item) => item.id)).toEqual([doc.find("site-popover")])
		expect(items.get(doc.find("site-scroll")!)!.attrs).toMatchObject({ scroll: "1", shrink: "1" })
		// The popover still opens from its toolbar button, even at the edge.
		expect(doc.find("site-arrow")).toBeUndefined()
		expect(panel.pivot).toBe(286 / 304 + " 0")
		expect(panel.rise).toBe("3")
		const action = items.get(doc.find("site-action")!)!.attrs
		expect(action).toMatchObject({ height: "32", radius: "16" })
		expect(action.shadow).toBeUndefined()
		const settings = items.get(doc.find("site-settings")!)!
		const rows = settings.children
			.map((id) => items.get(id)!)
			.filter((row) => row.attrs.class?.includes("site-row"))
		expect(rows.length).toBeGreaterThan(1)
		for (const row of rows) {
			expect(row.attrs.height).toBe("32")
			const [icon, text] = row.children.map((id) => items.get(id)!.attrs)
			expect(icon?.fill).toBeUndefined()
			expect(text).toMatchObject({ axis: "row", justify: "between" })
		}
	} finally {
		doc.dispose()
	}
})

it("keeps the original arrow and controls on other desktops", async () => {
	const { doc, patches } = documentFixture("view=overlay", {
		...sidebar(1),
		platform: "linux",
		site,
		overlay: { _tag: "SiteControls", anchor: { x: 1400, y: 50, width: 28, height: 28 } },
	})
	try {
		await waitFor(() => expect(doc.find("site-action")).toBeDefined())
		const items = projected(patches)
		const arrow = items.get(doc.find("site-arrow")!)!.attrs
		expect(arrow).toMatchObject({ left: "268", top: "-14", glyph: "site-arrow" })
		expect(arrow.hidden).toBeUndefined()
		expect(items.get(doc.find("site-popover")!)!.attrs).toMatchObject({ top: "95", rise: "14" })
		expect(items.get(doc.find("site-action")!)!.attrs).toMatchObject({ height: "40", shadow: "key" })
	} finally {
		doc.dispose()
	}
})

it("offers an extension's pin half there under the pointer, and keeps a pinned one solid", async () => {
	const extension = (id: string, name: string, pinned: boolean) => ({ id, name, version: "1", pinned })
	const { doc, patches } = documentFixture("view=overlay", {
		...sidebar(1),
		overlay: { _tag: "SiteControls", anchor: { x: 650, y: 20, width: 28, height: 28 } },
		extensions: [extension("a", "Blocker", true), extension("b", "Reader", false)],
		site,
	})
	try {
		await waitFor(() => expect(doc.find("site-pin")).toBeDefined())
		const pins = [...projected(patches).values()].filter((item) => item.attrs.class?.includes("site-pin"))
		// `.site-extension:hover .site-pin { opacity: 0.5 }`, and `.pinned` is always 1.
		expect(pins.map((pin) => pin.attrs.reveal)).toEqual([undefined, "0.5"])
	} finally {
		doc.dispose()
	}
})

it("shows each extension's icon on its tile, or a puzzle glyph when it has none", async () => {
	const icon = "bark-icon://abcdef0123456789abcd"
	const { doc, patches } = documentFixture("view=overlay", {
		...sidebar(1),
		overlay: { _tag: "SiteControls", anchor: { x: 650, y: 20, width: 28, height: 28 } },
		extensions: [
			{ id: "a", name: "Blocker", version: "1", pinned: true, icon },
			{ id: "b", name: "Reader", version: "1", pinned: false },
		],
		site,
	})
	try {
		await waitFor(() => expect(doc.find("site-extension")).toBeDefined())
		const items = projected(patches)
		const tiles = [...items.values()].filter((item) => item.attrs.class === "site-tile")
		const blockerChild = items.get(tiles[0]!.children[0]!)!
		const readerChild = items.get(tiles[1]!.children[0]!)!
		expect(blockerChild.tag).toBe("img")
		expect(blockerChild.attrs).toMatchObject({ src: icon, width: "20", height: "20" })
		expect(readerChild.attrs.glyph).toBe("icon-puzzle")
	} finally {
		doc.dispose()
	}
})

it("draws a prompt with no arrow when its address is in the hidden sidebar", async () => {
	const prompt: NonNullable<BrowserState["prompt"]> = {
		id: PromptId.make("p1"),
		origin: "https://meet.example.org",
		embedder: "https://portal.example.org",
		permissions: ["Camera"],
		link: null,
	}
	const shown = { ...sidebar(1), overlay: { _tag: "PermissionPrompt" as const }, prompt }
	const { doc, patches, state } = documentFixture("view=overlay", shown)
	try {
		await waitFor(() => expect(doc.find("prompt-popover")).toBeDefined())
		const attrs = (name: string) => projected(patches).get(doc.find(name)!)!.attrs
		const arrow = doc.find("site-arrow")!
		expect(projected(patches).get(arrow)!.attrs.hidden).toBeUndefined()
		expect(attrs("prompt-popover").width).toBe("320")
		expect(attrs("prompt-popover")).not.toHaveProperty("material")
		// The paragraphs keep the browser's margins: each block 14 under the last, the answers 16.
		const items = [...projected(patches).values()]
		const texts = items.filter((item) => item.attrs.part === "ts-text")
		expect(texts.find((item) => item.attrs.rich === "1")?.attrs).toMatchObject({
			"margin-top": "14",
			rich: "1",
		})
		expect(texts.find((item) => item.attrs.color === "ink-muted")?.attrs["margin-top"]).toBe("14")
		expect(items.find((item) => item.attrs.part === "ts-grid")?.attrs).toMatchObject({
			"margin-top": "16",
			columns: "3",
		})
		state({ ...shown, sidebarVisible: false })
		await waitFor(() => expect(projected(patches).get(arrow)!.attrs.hidden).toBe("1"))
		expect(attrs("prompt-popover")).toMatchObject({ left: "8", top: "12" })
	} finally {
		doc.dispose()
	}
})

it("scrolls a long menu to the row the arrow keys reach", async () => {
	const items = Array.from({ length: 60 }, (_, index) => ({
		_tag: "Action" as const,
		id: index,
		label: "Page " + index,
		enabled: true,
		checked: null,
	}))
	const { doc, controls, patches } = documentFixture("view=overlay", {
		...testBrowser,
		overlay: { _tag: "Menu" },
		menu: { id: MenuId.make(1), label: "History", x: 300, y: 200, viewport: WINDOW, items },
	})
	try {
		await waitFor(() => expect(doc.find("Page 59")).toBeDefined())
		const menuItems = projected(patches)
		capture("history-menu", menuItems)
		const menu = menuItems.get(doc.find("bark-menu")!)!.attrs
		// Taller than the window, it is cut 8 short of the foot and scrolls.
		expect(menu).toMatchObject({ material: "glass", top: "8", maxHeight: "884", scroll: "1" })
		doc.input({ id: 0, kind: "keydown", value: "ArrowUp" })
		await waitFor(() =>
			expect(controls.map((line) => JSON.parse(line))).toContainEqual(
				expect.objectContaining({ action: "scroll", data: String(doc.find("Page 59")) }),
			),
		)
		expect(projected(patches).get(doc.find("Page 59")!)!.attrs.fill).toBe("tile-hover")
	} finally {
		doc.dispose()
	}
})

it("sets the find bar 16 into its fitted view, with a field as tall as the bar", async () => {
	const { doc, patches } = documentFixture("view=overlay", {
		...testBrowser,
		overlay: { _tag: "Find", request: 1, searched: true, matches: 0, active: 0 },
	})
	try {
		await waitFor(() => expect(doc.find("find-bar")).toBeDefined())
		const items = projected(patches)
		capture("find-bar", items)
		expect(items.get(doc.find("find-bar")!)!.attrs).toMatchObject({
			left: "16",
			top: "16",
			width: "340",
			height: "44",
			material: "glass",
			radius: "9999",
			materialToken: "floating",
			materialFallback: "sheet",
			shadow: "bar",
		})
		const field = [...items.values()].find(
			(item) => item.tag === "input" && item.attrs.label === "Find in page",
		)!.attrs
		const pad = String((44 - 14 * 1.3) / 2)
		expect(field).toMatchObject({ "padding-top": pad, "padding-bottom": pad, caret: "ink-accent" })
		expect(field.fill).toBeUndefined()
	} finally {
		doc.dispose()
	}
})
