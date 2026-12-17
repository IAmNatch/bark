/**
 * The Shortcuts sheet (`Shortcuts.ts`), and the close button every sheet that has one shares, by their parts
 * (`palette-part.ts`). The sheet is the palette's old box with parts of its own under its field, so it is
 * drawn by the box's recipes (`Panels.ts`) and then by these, which have the last word.
 */
import type { Node } from "./Host.ts"
import {
	isPalettePart,
	type PalettePart,
	type PaletteRecipes,
	sheetOf as sheetNamed,
} from "../palette-part.ts"
import { nativeStyle, type ShellStyle } from "./Styles.ts"
import { numberRow } from "./Wire.ts"

type Size = { width: number; height: number }
type Attributes = Record<string, string>

const SIDES = ["top", "right", "bottom", "left"] as const
// The close button's and an Archive choice's ring for the keyboard: 2 points of the muted ink, 2 out.
const FOCUS_RING = numberRow("focusRing", [2, 2], "ink-muted")

const look = (style: ShellStyle) => nativeStyle(style, false)
/** What a sheet's part looks like, by part. A part under a rule has the rule's pixel in its inset. */
const recipes: PaletteRecipes<Attributes> = {
	// A round button in the key colour.
	"sheet-close": look({
		layout: "row",
		justify: "center",
		width: 30,
		height: 30,
		radius: 15,
		background: "key",
		foreground: "muted",
	}),
	"archive-empty": look({ inset: [29, 24, 32, 24], align: "center", foreground: "muted", size: 13 }),
}
/** A row of the shortcuts sheet (`shortcuts-row`): an action and its keys at its two ends. */
const shortcutsRow = look({ justify: "between", height: 36, size: 13, hover: "key" })

/** The Shortcuts sheet, when a part is in it. */
const sheetOf = (n: Node) => {
	for (let at: Node | undefined = n; at; at = at.parent)
		if (at.part === "palette") {
			const sheet = sheetNamed(at.attrs)
			return sheet === "shortcuts" ? at : undefined
		}
	return undefined
}

/** What a part of these sheets adds to the palette's recipe for it. `a` already holds that one. */
export function sheetStyle(n: Node, a: Attributes, { height: h }: Size) {
	const classes = n.style?.classes ?? []
	const has = (name: string) => classes.includes(name)
	const is = (name: PalettePart) => n.part === name
	const under = (name: PalettePart) => n.parent?.part === name
	// A recipe here names every inset its part has, and a button comes with some of its own.
	const apply = (recipe: Attributes | undefined) => {
		if (!recipe) return
		if (n.tag === "button") for (const side of SIDES) delete a["padding-" + side]
		Object.assign(a, recipe)
	}
	// The close button is the same one on every sheet that has it, Settings included.
	if (is("sheet-close")) {
		apply(recipes["sheet-close"])
		// The key colour under the pointer becomes the line colour: the difference between the two, laid over it.
		Object.assign(a, { hover: "ink-text@0.05", pressScale: "0.96", focusRing: FOCUS_RING })
		delete a.press
		return
	}
	// Its glyph brightens to the text's ink under the pointer.
	if (has("icon") && under("sheet-close")) {
		Object.assign(a, { color: "ink-muted", hoverColor: "ink-text" })
		// 18 in a sheet's field, 16 in the head of Settings.
		if (n.parent?.parent?.part === "palette-field") a.width = a.height = "18"
		return
	}
	const sheet = sheetOf(n)
	if (!sheet) return
	if (n.tag === "text") {
		if (under("archive-empty")) a.wrap = a.centerText = "1"
		return
	}
	if (n === sheet) {
		// As tall as what they list, up to their own limit.
		delete a.height
		const limit = sheetNamed(n.attrs) === "shortcuts" ? 640 : 600
		a.maxHeight = String(Math.max(1, Math.min(limit, h * 0.82 - 24)))
		return
	}
	if (isPalettePart(n.part)) apply(recipes[n.part])
	if (n.in("shortcuts-row")) apply(shortcutsRow)
	// The list gives way to the sheet's limit and scrolls, where the palette's fills a fixed panel.
	if (is("palette-results")) {
		delete a.grow
		a.shrink = "1"
	}
	if (n.in("shortcuts-row")) delete a.press
	// A rule and some air between two groups.
	if (is("shortcuts-section") && n.parent?.children[0] !== n)
		Object.assign(a, { "margin-top": "8", "padding-top": "1", ruleTop: "ink-line" })
	if (is("palette-heading") && under("shortcuts-section")) {
		delete a.height
		Object.assign(a, nativeStyle({ inset: [14, 10, 6, 10], size: 12, tracking: 0 }, false))
	}
	if (is("archive-empty")) a.ruleTop = "ink-line"
}
