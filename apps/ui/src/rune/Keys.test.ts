import { waitFor } from "./wait-for.ts"
import { type MenuEntry, MenuId } from "@bark/protocol"
import { expect, it } from "vitest"
import { testBrowser } from "../test-shell.ts"
import { documentFixture } from "./fixture.ts"
import type { Patch } from "./Host.ts"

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

const action = (id: number, label: string, enabled = true): MenuEntry => ({
	_tag: "Action",
	id,
	label,
	enabled,
	checked: null,
})

const items: ReadonlyArray<MenuEntry> = [
	action(1, "Copy Link"),
	action(2, "Duplicate"),
	action(3, "Close Nothing", false),
	{ _tag: "Separator" },
	{
		_tag: "Submenu",
		label: "Move to Profile",
		enabled: true,
		items: [action(10, "Personal"), action(11, "Work")],
	},
	action(4, "Close Tab"),
]

const openMenu = () =>
	documentFixture("view=overlay", {
		...testBrowser,
		overlay: { _tag: "Menu" },
		menu: {
			id: MenuId.make(7),
			label: "Tab",
			x: 120,
			y: 80,
			viewport: { width: 900, height: 600 },
			items,
		},
	})

it("jumps an open menu to the row a typed character starts, and leaves a held ⌘ to the shortcut", async () => {
	const { doc, patches, commands } = openMenu()
	try {
		await waitFor(() => expect(doc.find("Close Tab")).toBeDefined())
		const lit = () =>
			[...projected(patches).values()]
				.filter((item) => {
					const classes = item.attrs.class?.split(" ") ?? []
					return classes.includes("bark-menu-row") && classes.includes("highlighted")
				})
				.map((item) => item.attrs.label)
		// The native side reports a character nothing in the tree took as a key on the document.
		const type = (value: string, meta = false) => doc.input({ id: 0, kind: "keydown", value, meta })
		expect(type("c")).toBe(true)
		await waitFor(() => expect(lit()).toEqual(["Copy Link"]))
		// On from the highlighted row, past the one that cannot be chosen, whatever the case.
		type("C")
		await waitFor(() => expect(lit()).toEqual(["Close Tab"]))
		type("c")
		await waitFor(() => expect(lit()).toEqual(["Copy Link"]))
		type("d", true)
		type("x")
		await new Promise((resolve) => setTimeout(resolve, 30))
		expect(lit()).toEqual(["Copy Link"])
		type("m")
		await waitFor(() => expect(lit()).toEqual(["Move to Profile"]))
		expect(commands).toEqual([])
	} finally {
		doc.dispose()
	}
})

it("opens a submenu with Right, closes one level with Escape and chooses with Return", async () => {
	const { doc, commands } = openMenu()
	try {
		await waitFor(() => expect(doc.find("Close Tab")).toBeDefined())
		const key = (value: string) => doc.input({ id: 0, kind: "keydown", value })
		key("m")
		key("ArrowRight")
		await waitFor(() => expect(doc.find("Work")).toBeDefined())
		key("Escape")
		await waitFor(() => expect(doc.find("Work")).toBeUndefined())
		expect(commands).toEqual([])
		key("Enter")
		await waitFor(() => expect(doc.find("Work")).toBeDefined())
		key("End")
		key("Enter")
		await waitFor(() => expect(commands).toEqual([{ _tag: "ChooseMenuItem", menu: 7, item: 11 }]))
	} finally {
		doc.dispose()
	}
})

it("closes the whole menu on Escape with no submenu open", async () => {
	const { doc, commands } = openMenu()
	try {
		await waitFor(() => expect(doc.find("Close Tab")).toBeDefined())
		doc.input({ id: 0, kind: "keydown", value: "ArrowDown" })
		doc.input({ id: 0, kind: "keydown", value: "Escape" })
		await waitFor(() => expect(commands).toEqual([{ _tag: "DismissMenu", menu: 7 }]))
	} finally {
		doc.dispose()
	}
})
