import type { BrowserState } from "@bark/protocol"
import { sheetStyle } from "./Sheets.ts"
import { pageStyle } from "./SettingsPages.ts"
import { popoverStyle } from "./Popovers.ts"
import { cardStyle } from "./Cards.ts"
import { folderPreviewStyle } from "./FolderPreview.ts"
import { settingsStyle } from "./Settings.ts"
import { splitDragStyle } from "./SplitDrag.ts"
import { welcomeStyle } from "./Welcome.ts"
import { importStyle } from "./Imports.ts"
import { peekLittleStyle } from "./PeekLittle.ts"
import { switcherStyle } from "./Switcher.ts"
import { linkPreviewStyle } from "./LinkPreview.ts"
import { littleMoveStyle } from "./LittleMove.ts"
import type { Node } from "./Host.ts"
import { INHERITED, nativeStyle, type ShellStyle } from "./Styles.ts"
import { always, cascade, type Part, rule, type Rule, where } from "./rules.ts"
import { isPalettePart, type PalettePart, type PaletteRecipes, sheetOf } from "../palette-part.ts"
import { numberRow } from "./Wire.ts"

type Size = { width: number; height: number }
export interface Surface {
	size: () => Size
	control: (action: string, data: string) => void
}

const row: ShellStyle = { layout: "row", gap: 6 }
const button: ShellStyle = {
	...row,
	height: 30,
	radius: 7,
	inset: [0, 7, 0, 7],
	hover: "key",
	press: "line",
}
// A sheet in the palette colour under the palette's shadow: the palette and what borrows it.
const card: ShellStyle = { background: "palette", radius: 14, shadow: "palette", padding: 10, gap: 6 }
// A small heading over a group of rows.
const eyebrow: ShellStyle = { foreground: "muted", size: 11, weight: 600 }
// These recipes are shared by every row. Compile once, including across resizes.
const buttonAttrs = nativeStyle(button, false)
const recipes = new Map<string, ReturnType<typeof nativeStyle>>()
function group(names: string, style: ShellStyle) {
	const attrs = nativeStyle(style, false)
	for (const name of names.split(" ")) recipes.set(name, attrs)
}
group("spacer", { expand: true })
const PALETTE_FIELD = 52
// The command palette's parts. The Archive and the shortcuts sheet borrow its field, rows and headings.
const paletteRecipes: PaletteRecipes<Record<string, string>> = {
	"palette-field": nativeStyle({ ...row, gap: 12, height: PALETTE_FIELD, inset: [0, 16, 0, 16] }, false),
	"palette-input": nativeStyle({ expand: true }, false),
	// 2 above, 8 at the sides and below, under a 1 point rule drawn inside the box.
	"palette-results": nativeStyle({ inset: [3, 8, 8, 8] }, false),
	"palette-heading": nativeStyle({ ...eyebrow, tracking: 0.22, inset: [10, 10, 4, 10] }, false),
	"palette-row": nativeStyle(
		{ ...row, gap: 12, height: 40, inset: [0, 10, 0, 10], radius: 9, size: 14 },
		false,
	),
	"palette-detail": nativeStyle({ expand: true, foreground: "muted", size: 13, weight: 400 }, false),
	// One line of inline content: its words, then the glyph a mod's view row ends with.
	"palette-hint": nativeStyle({ layout: "row", gap: 0, foreground: "muted", size: 12 }, false),
	"palette-keys": nativeStyle({ ...row, gap: 3 }, false),
	// What Tab would narrow to, at the field's end ("Search Tabs  Tab"), and the pill a scope puts before it.
	"palette-scope-hint": nativeStyle({ ...row, gap: 6, foreground: "muted", size: 13 }, false),
	"palette-scope-pill": nativeStyle(
		{ ...row, height: 24, inset: [0, 8, 0, 8], radius: 6, size: 13, weight: 600 },
		false,
	),
}
group("new-menu-title", { expand: true })
// The plus menu, from the `.new-menu-*` rules: always dark, whatever the theme's scheme.
group("new-menu-row", { ...row, gap: 12, height: 38, inset: [0, 10, 0, 10], radius: 9, weight: 600 })
group("new-menu-shortcut", { ...row, gap: 3, weight: 500 })
group("mod-titlebar", row)

const clamp = (value: number, limit: number) => Math.max(0, Math.min(value, limit))
export function panelStyle(n: Node, a: Record<string, string>, size: Size, state: BrowserState | null) {
	if (welcomeStyle(n, a, size.width, size.height, state)) return
	if (importStyle(n, a, size.width, size.height, state)) return
	// What the main window's rules handed down is not the part's own. It is set aside, so that what a
	// recipe sets is its own whatever the value: the same ink as the one handed down is still a choice.
	const handed = new Map<string, string | undefined>()
	for (const k of n.style?.inherited ?? []) {
		handed.set(k, a[k])
		delete a[k]
	}
	partStyle(n, a, size, state)
	settingsStyle(n, a, size, state)
	sheetStyle(n, a, size)
	popoverStyle(n, a, size, state)
	cardStyle(n, a, size, state)
	folderPreviewStyle(n, a, size, state)
	peekLittleStyle(n, a, size, state)
	switcherStyle(n, a, size)
	linkPreviewStyle(n, a, size, state)
	littleMoveStyle(n, a, size, state)
	pageStyle(n, a, size)
	// CSS hands colour and font down the tree. A part keeps what a recipe of its own set and
	// takes the rest from its parent as drawn, so a row's recipe reaches the labels inside it.
	const from = n.parent?.item?.attrs
	for (const k of INHERITED) {
		if (a[k] !== undefined) continue
		const value = from?.[k] ?? handed.get(k)
		if (value !== undefined) a[k] = value
	}
}

function partStyle(n: Node, a: Attributes, size: Size, state: BrowserState | null) {
	const { width: w, height: h } = size
	const classes = n.style?.classes ?? []
	const has = (name: string) => classes.includes(name)
	if (n.tag === "text") {
		if (
			n.parent?.tag === "p" ||
			(n.parent?.tag === "strong" && !n.parent.parent?.has("mod-command-header"))
		)
			a.wrap = "1"
		// The completion keeps every space: each one typed holds its place under the field's.
		if (n.parent?.part === "palette-typed" || n.parent?.part === "palette-rest") a.pre = "1"
		return
	}
	const fraction = n.attrs.get("data-fraction")
	if (fraction !== undefined) {
		style(a, { height: 5, radius: 3, background: "line" })
		a.progress = String(Number(fraction) * 100)
	}
	if (has("overlay") || has("little-arc") || has("mod-window")) {
		full(a)
		if (has("overlay")) delete a.fill
		return
	}
	if (n.parent?.has("overlay")) {
		a.layer = "1"
		at(a, 0, 0)
		full(a)
		if (!n.children.length || has("leaving") || (n.part === "palette-layer" && !n.in("open")))
			a.hidden = "1"
		return
	}
	if (splitDragStyle(n, a, w, h, state)) return
	if (has("backdrop") || n.attrs.has("hidden")) {
		a.hidden = "1"
		return
	}
	cascade(PARTS, partOf(n, size, state, true), a)
	const plain = partOf(n, size, state, false)
	cascade(PALETTE, plain, a)
	cascade(NEW_MENU, plain, a)
}

type Attributes = Record<string, string>
/** A part of a surface as its rules see it (`Part` in `rules.ts`), with the surface's size and the state. */
interface PanelPart extends Part {
	readonly n: Node
	readonly classes: ReadonlyArray<string>
	readonly w: number
	readonly h: number
	readonly state: BrowserState | null
}
/**
 * `n` as the rules see it. The surface's own rules read the classes the main window's styles gave it (`styled`),
 * the palette's and the plus menu's its class attribute; either reads its parent's class attribute.
 */
const partOf = (
	n: Node,
	{ width: w, height: h }: Size,
	state: BrowserState | null,
	styled: boolean,
): PanelPart => {
	const classes = styled ? (n.style?.classes ?? []) : (n.attrs.get("class")?.split(" ") ?? [])
	return {
		tag: n.tag,
		has: (name) => classes.includes(name),
		attr: (name) => n.attrs.get(name),
		inside: (name) => n.parent?.has(name) === true,
		parentTag: n.parent?.tag,
		n,
		classes,
		w,
		h,
		state,
	}
}
const part = rule<PanelPart, Attributes>
const every = always<PanelPart, Attributes>
const on = where<PanelPart, Attributes>
/** Whether it is the palette part `name`, in every one of `states`. */
const is =
	(name: PalettePart, ...states: ReadonlyArray<string>) =>
	({ n }: PanelPart) =>
		n.part === name && states.every((state) => n.in(state))
/** Whether the part it is in is the palette part `name`, in every one of `states`. */
const under =
	(name: PalettePart, ...states: ReadonlyArray<string>) =>
	({ n }: PanelPart) =>
		n.parent?.part === name && states.every((state) => n.parent?.in(state) === true)
const both =
	(...tests: ReadonlyArray<(part: PanelPart) => boolean>) =>
	(part: PanelPart) =>
		tests.every((test) => test(part))
const icon = ({ has }: PanelPart) => has("icon")
const style = (a: Attributes, s: ShellStyle) => Object.assign(a, nativeStyle(s, false))
const at = (a: Attributes, x: number, y: number) =>
	Object.assign(a, { absolute: "1", left: String(x), top: String(y) })
const full = (a: Attributes) => Object.assign(a, { width: "100%", height: "100%" })
/** A panel `width` by `height` at `x`, `y`, kept 8 inside the surface. */
const panel = (
	a: Attributes,
	{ w, h }: PanelPart,
	width: number,
	height: number,
	x = (w - width) / 2,
	y = (h - height) / 2,
	look = card,
) => {
	const cw = Math.min(width, Math.max(1, w - 16)),
		ch = Math.min(height, Math.max(1, h - 16))
	style(a, { ...look, width: cw, height: ch })
	a.panel = "1"
	at(a, 8 + clamp(x - 8, w - cw - 16), 8 + clamp(y - 8, h - ch - 16))
}
// The window point a placed panel hangs from, in units of its own box: it opens about it.
const pivot = (a: Attributes, x: number, y: number) => {
	a.pivot = numberRow("pivot", [
		(x - Number(a.left)) / Number(a.width),
		(y - Number(a.top)) / Number(a.height),
	])
}

/** The surfaces' own rules, from the web's: buttons, key caps, rows picked, the palette's box and fields. */
const PARTS: ReadonlyArray<Rule<PanelPart, Attributes>> = [
	part("button:not(.icon-button):not(.mod-expand)", buttonAttrs),
	every(({ n, classes }, a) => {
		if (isPalettePart(n.part)) Object.assign(a, paletteRecipes[n.part])
		for (const name of classes) {
			const recipe = recipes.get(name)
			if (recipe) Object.assign(a, recipe)
		}
	}),
	part(".toast-text", { shrink: "1" }),
	part("hr", (_, a) => {
		delete a.grow
		style(a, { height: 1, margin: [3, 0, 3, 0] })
	}),
	// One key cap for every surface: the web's are 11px, 20 tall and at least 18 wide.
	part("kbd:not(.new-menu-shortcut)", (_, a) => {
		style(a, {
			layout: "row",
			justify: "center",
			height: 20,
			inset: [0, 4, 0, 4],
			radius: 5,
			background: "key",
			foreground: "muted",
			size: 11,
			weight: 500,
			numeric: "tabular",
		})
		a.minWidth = "18"
	}),
	part(".highlighted, .selected, [aria-pressed=true], [aria-selected=true]", { fill: "ink-line" }),
	// The web keeps a selected segment or row in the text colour and marks it with its fill.
	// Only a picked icon takes the accent, and a primary button inverts.
	part(".chosen", { color: "ink-accent" }),
	part("button.primary", (_, a) => style(a, { background: "text", foreground: "palette" })),
	part(".site-backdrop, .te-outside, .dl-outside, .bark-menu-backdrop", (_, a) => {
		at(a, 0, 0)
		full(a)
	}),
	on(is("palette-backdrop"), (_, a) => {
		at(a, 0, 0)
		full(a)
		a.fill = "scrim"
	}),
	// `Settings.ts` sizes and places the Settings sheet.
	on(({ n }) => n.part === "palette" && sheetOf(n.attrs) === "settings", { panel: "1" }),
	on(
		({ n }) => n.part === "palette" && sheetOf(n.attrs) !== "settings",
		(p, a) => {
			const { n, w, h } = p
			if (n.children.some((c) => c.has("mod-command-header"))) {
				// A mod's command: its header over the box the manifest asked for, edge to edge as on the web.
				const box = Number(n.children.find((c) => c.has("mod-widget"))?.attrs.get("data-height"))
				panel(a, p, 600, 48 + (Number.isFinite(box) ? box : 0), (w - 600) / 2, h * 0.15, {
					...card,
					padding: 0,
					gap: 0,
				})
				a.clip = "1"
			} else {
				// 18% of the window down, and as tall as what it lists, up to a limit its borrowers raise.
				const width = Math.max(1, Math.min(640, w - 48))
				const sheet = sheetOf(n.attrs)
				const limit = sheet === "archive" ? 600 : sheet === "shortcuts" ? 640 : 520
				style(a, { ...card, padding: 0, gap: 0, radius: 18, width })
				a.panel = "1"
				at(a, (w - width) / 2, h * 0.18)
				a.maxHeight = String(Math.max(1, Math.min(limit, h * 0.82 - 24)))
				a.clip = "1"
			}
		},
	),
	// `.new-menu`: its right edge 22 past the plus's middle, kept 8 inside the window, and its
	// arrow's tip 4 above the plus. The web never moves it down, so neither does this.
	part(".new-menu", ({ n, w, h, state }, a) => {
		const overlay = state?.overlay
		const anchor = overlay && "anchor" in overlay ? overlay.anchor : null
		const middle = anchor ? anchor.x + anchor.width / 2 : 0
		const height = 12 + n.children.reduce((sum, c) => sum + (c.tag === "hr" ? 11 : 38), 0)
		const left = Math.max(8, Math.min(middle + 22 - NEW_MENU_WIDTH, w - NEW_MENU_WIDTH - 8))
		const top = (anchor?.y ?? h) - 12 - height
		style(a, { width: NEW_MENU_WIDTH, height, radius: 14, padding: 6, gap: 0, shadow: "new-menu" })
		Object.assign(a, { panel: "1", fill: "new-menu", color: NEW_MENU_TEXT })
		at(a, left, top)
		// A 12 point square on its corner, 5 below the card, over the plus.
		a.arrow = numberRow("arrow", [middle - left - 6, height - 7])
		pivot(a, middle, top + height + 8)
	}),
	part("input[role=combobox]", { navigate: "1" }),
	// The palette's own field takes ⌃J/K/N/P (`fields.rs`), and Tab while it offers a scope to narrow to,
	// and reports where it is with its keys, where an extension's popup hangs from; the Archive's search
	// keeps Tab for moving focus.
	on(
		both(under("palette-input"), ({ tag, attr }) => tag === "input" && attr("role") === "combobox"),
		{
			palette: "1",
			anchor: "1",
		},
	),
	part("input[role=combobox]", ({ attr }, a) => {
		if (attr("data-scope")) a.scope = "1"
		const suffix = attr("data-completion")
		if (suffix) a.completion = suffix
	}),
	part(".selected > .icon", { color: "ink-accent" }),
	part("input, textarea", ({ n, tag, attr }, a) => {
		const type = attr("type") ?? "text"
		a.type = type
		a.placeholder = attr("placeholder") ?? ""
		if (type === "checkbox") {
			a.toggle = "1"
			style(a, {
				width: 18,
				height: 18,
				radius: 5,
				background: n.attrs.has("checked") ? "accent" : "field",
			})
			return
		}
		style(a, { height: tag === "textarea" ? 105 : 32, justify: "center", radius: 6, foreground: "text" })
		if (n.parent?.part === "palette-input") a.width = "100%"
		else if (n.parent?.item?.attrs.axis === "row") a.grow = "1"
		if (type === "range") {
			a.range = attr("value") ?? "0"
			a.min = attr("min") ?? "0"
			a.step = attr("step") ?? "1"
			return
		}
		const plain = n.parent?.part === "palette-input" || n.parent?.has("find-bar")
		if (plain || n.parent?.part === "palette-field" || attr("autocomplete") === "username")
			a.autofocus = "1"
		if (tag === "textarea") style(a, { background: "key", padding: 8 })
		else if (!plain) style(a, { background: "key", inset: [8, 7, 8, 7] })
		else style(a, { inset: [8, 0, 8, 0] })
	}),
]

/** The plus menu's own colours (`.new-menu`): light text on a dark card in every theme. */
const NEW_MENU_WIDTH = 248
const NEW_MENU_TEXT = "#fbf3ee"

/**
 * The command palette's parts: the query in its own larger type, the results under a rule, and rows whose
 * title, detail and hint share the line.
 */
const PALETTE: ReadonlyArray<Rule<PanelPart, Attributes>> = [
	on(is("palette-input"), { height: "100%", justify: "center", clip: "1" }),
	// The field's input: the field's full height, with no box of its own.
	on(
		both(
			({ tag }) => tag === "input",
			(p) => under("palette-input")(p) || under("palette-field")(p),
		),
		(_, a) => {
			// Rune sets a field's line at the top of its box, so the padding centres it.
			const pad = (PALETTE_FIELD - 17 * 1.3) / 2
			for (const side of ["right", "left"]) delete a["padding-" + side]
			style(a, {
				height: PALETTE_FIELD,
				size: 17,
				weight: 400,
				tracking: -0.17,
				inset: [pad, 0, pad, 0],
			})
			delete a.fill
			Object.assign(a, {
				caret: "ink-accent",
				selection: "ink-accent",
				selectionInk: "ink-palette",
				placeholderInk: "ink-muted",
			})
		},
	),
	// The completion lies over the query in the same type: the typed part, unseen, holds its place.
	on(is("palette-completion"), (_, a) => {
		style(a, { layout: "row", gap: 0, size: 17, weight: 400, tracking: -0.17 })
		Object.assign(a, { absolute: "1", left: "0", top: "0", width: "100%", height: "100%", inert: "1" })
	}),
	on(is("palette-typed"), { opacity: "0" }),
	// A site's pill in the site's colour, as Arc's; the Tabs and Actions pills in the accent.
	on(is("palette-scope-pill"), ({ attr }, a) =>
		Object.assign(a, { fill: attr("data-color") ?? "ink-accent", color: "#ffffff" }),
	),
	on(is("palette-rest"), { fill: "ink-accent@0.3", shrink: "1" }),
	// It scrolls with 8 of room at its ends, under a rule. Empty, it and its rule are not drawn.
	on(is("palette-results"), ({ n }, a) => {
		Object.assign(a, { scroll: "1", scrollMargin: "8", ruleTop: "ink-line", shrink: "1" })
		if (!n.children.length) a.hidden = "1"
	}),
	// A row reports where it is with its click, where a picked extension's popup hangs from.
	on(is("palette-row"), { anchor: "1" }),
	on(is("palette-row", "highlighted"), {
		fill: "ink-accent+ink-palette@0.16",
		ring: "ink-accent@0.15",
		ringWidth: "1",
	}),
	// The field is muted and its input is not: only the glyph takes the field's colour.
	on(both(icon, under("palette-field")), { color: "ink-muted" }),
	on(
		both(under("palette-row", "highlighted"), (p) => icon(p) || is("palette-hint")(p)),
		{ color: "ink-text" },
	),
	on(
		both(icon, under("palette-row"), ({ n }) => n.parent?.in("highlighted") !== true),
		{
			color: "ink-muted",
		},
	),
	// It keeps its width, up to 62% of the row inside its padding and the list's.
	on(both(is("palette-title"), under("palette-row")), ({ w }, a) =>
		Object.assign(a, { maxWidth: String((Math.min(640, w - 48) - 36) * 0.62), clip: "1" }),
	),
	on(
		both(
			({ has }) => has("icon") || has("favicon"),
			(p) => under("palette-row")(p) || under("palette-field")(p) || p.inside("new-menu-row"),
		),
		{ width: "18", height: "18" },
	),
	// A row's key caps: a size up from the other surfaces' caps, with an edge and a lip.
	on(
		both(({ tag }) => tag === "kbd", under("palette-keys")),
		({ n }, a) => {
			style(a, { height: 22, inset: [0, 5, 0, 5], radius: 6, size: 12 })
			const on = n.parent?.parent?.in("highlighted") === true
			Object.assign(a, {
				minWidth: "22",
				fill: on ? "ink-card" : "ink-text@0.04",
				color: on ? "ink-text" : "ink-muted",
				ring: "ink-line",
				ringWidth: "1",
				lip: "ink-line",
			})
		},
	),
]

/** The plus menu's rows (`.new-menu-*`). The pointer and the arrow keys both move `highlighted`: no hover of its own. */
const NEW_MENU: ReadonlyArray<Rule<PanelPart, Attributes>> = [
	part(".new-menu-rule", (_, a) =>
		Object.assign(a, nativeStyle({ height: 1, margin: [5, 10, 5, 10] }, false), { fill: "#ffffff1f" }),
	),
	part(".new-menu-shortcut", { color: NEW_MENU_TEXT + "e6" }),
	part(".new-menu-row", (_, a) => {
		delete a.hover
		a.press = "new-menu-press"
	}),
	part(".new-menu-row[disabled]", (_, a) => {
		a.opacity = "0.4"
		delete a.press
	}),
	part(
		".new-menu-row.highlighted",
		{ fill: "new-menu-hover" },
		({ attr }) => attr("disabled") === undefined,
	),
]
