/**
 * The Tessera tags' looks on Rune, found by the hooks Tessera's web marks them with (`tessera/primitives.ts`:
 * `data-ts`, `data-ts-part`, `data-ts-slot` and an option as `data-<name>`): the command palette's sheet, its
 * field, its list and its rows, as the palette's own parts were drawn. `Panels.ts` runs these after its own
 * rules, so they win where both set a value, as a later stylesheet does.
 */
import type { BrowserState } from "@bark/protocol"
import type { Node } from "./Host.ts"
import { nativeStyle, type ShellStyle } from "./Styles.ts"
import { tesseraSettingsStyle, tesseraSettingsText } from "./TesseraSettings.ts"
import { inSwitcher } from "./Switcher.ts"
import { inTesseraPopover } from "./Popovers.ts"
import { numberRow } from "./Wire.ts"

type Attributes = Record<string, string>
interface Size {
	readonly width: number
	readonly height: number
}

/** The Tessera tag `n` is (`ts:sheet` is `sheet`), if it is the outer node of one. */
const tag = (n: Node | undefined) => n?.attrs.get("data-ts")
/** The part of a Tessera tag `n` is (a field's `input`, a row's `title`). */
const part = (n: Node | undefined) => n?.attrs.get("data-ts-part")
/** Whether `n` is a part of a Tessera tag `owner` (or of a part of it, `via`). */
const partOf = (n: Node, name: string, owner: string, via?: string) => {
	if (part(n) !== name) return false
	const up = n.parent
	if (via === undefined) return tag(up) === owner
	return part(up) === via && tag(up?.parent) === owner
}
const option = (n: Node | undefined, name: string) => n?.attrs.get(`data-${name}`)

/**
 * The name a test or the smoke run finds a Tessera node by, as it finds a part (`part.ts`): `ts-item` for a
 * tag's outer node, `ts-item-control` for one of its parts or `ts-item-trailing` for one of its slots.
 */
export function tesseraPart(n: Node) {
	const own = tag(n)
	// A slot is named for the tag it fills: `ts-searchField-trailing`.
	const name = own === "slot" ? option(n, "ts-slot") : own === undefined ? part(n) : undefined
	if (own !== undefined && own !== "slot") return `ts-${own}`
	if (name === undefined) return undefined
	for (let up = n.parent; up !== undefined; up = up.parent) {
		const owner = tag(up)
		if (owner !== undefined && owner !== "slot") return `ts-${owner}-${name}`
	}
	return undefined
}

/** A Tessera node's states for a test: its own (`data-states`), and `current` for the keyboard's row. */
export function tesseraStates(n: Node) {
	const states = n.attrs.get("data-states")?.split(" ") ?? []
	if (part(n) === "control" && option(n.parent, "current") !== undefined) states.push("current")
	return states.length ? states.join(" ") : undefined
}

const PALETTE_FIELD = 52
const row: ShellStyle = { layout: "row", gap: 6 }
const card: ShellStyle = { background: "palette", radius: 14, shadow: "palette", padding: 10, gap: 6 }
// Each look compiled once, as `Panels.ts` compiles its recipes.
const look = (style: ShellStyle) => nativeStyle(style, false)
const LOOK = {
	field: look({ ...row, gap: 12, height: PALETTE_FIELD, inset: [0, 16, 0, 16] }),
	box: look({ expand: true }),
	token: look({ ...row, height: 24, inset: [0, 8, 0, 8], radius: 6, size: 13, weight: 600 }),
	hint: look({ ...row, gap: 6, foreground: "muted", size: 13 }),
	input: look({
		height: PALETTE_FIELD,
		size: 17,
		weight: 400,
		tracking: -0.17,
		// Rune sets a field's line at the top of its box, so the padding centres it.
		inset: [(PALETTE_FIELD - 17 * 1.3) / 2, 0, (PALETTE_FIELD - 17 * 1.3) / 2, 0],
	}),
	completion: look({ layout: "row", gap: 0, size: 17, weight: 400, tracking: -0.17 }),
	// 2 above, 8 at the sides and below, under a 1 point rule drawn inside the box.
	results: look({ inset: [3, 8, 8, 8] }),
	heading: look({ foreground: "muted", size: 11, weight: 600, tracking: 0.22, inset: [10, 10, 4, 10] }),
	listHeading: look({ foreground: "muted", size: 12, weight: 600, tracking: 0, inset: [14, 10, 6, 10] }),
	control: look({ ...row, gap: 12, height: 40, inset: [0, 10, 0, 10], radius: 9, size: 14 }),
	listControl: look({
		...row,
		gap: 12,
		justify: "between",
		height: 36,
		inset: [0, 10, 0, 10],
		radius: 9,
		size: 13,
		hover: "key",
	}),
	detail: look({ expand: true, foreground: "muted", size: 13, weight: 400 }),
	trailing: look({ layout: "row", gap: 0, foreground: "muted", size: 12 }),
	keys: look({ ...row, gap: 3 }),
	cap: look({ height: 22, inset: [0, 5, 0, 5], radius: 6, size: 12 }),
	kbd: look({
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
	}),
	header: look({ ...row, height: 48, inset: [0, 12, 0, 12], foreground: "muted", size: 12 }),
	row: look(row),
	mods: look({ inset: [1, 12, 6, 12] }),
	// A sheet's round close button, in the key colour.
	close: look({
		layout: "row",
		justify: "center",
		width: 30,
		height: 30,
		radius: 15,
		background: "key",
		foreground: "muted",
	}),
	// A band of settings under the field (the Archive's choice of when tabs go, or History's filters/footer).
	band: look({ layout: "row", gap: 10, inset: [9, 16, 8, 16], size: 12 }),
	bandField: look({ layout: "row", gap: 6, align: "center", size: 12, foreground: "muted" }),
	bandInput: look({
		height: 26,
		width: 96,
		inset: [0, 8, 0, 8],
		radius: 7,
		background: "key",
		foreground: "text",
		size: 12,
		numeric: "tabular",
	}),
	bandButton: look({
		layout: "row",
		gap: 5,
		justify: "center",
		height: 26,
		inset: [0, 10, 0, 10],
		radius: 7,
		background: "key",
		foreground: "muted",
		size: 12,
	}),
	track: look({ layout: "row", gap: 2, padding: 3, radius: 10, background: "key" }),
	segment: look({ layout: "row", justify: "center", gap: 5, height: 26, inset: [0, 10, 0, 10], radius: 7 }),
	segmentOn: look({ background: "card", shadow: "card" }),
	empty: look({ inset: [29, 24, 32, 24], gap: 10, align: "center", foreground: "muted", size: 13 }),
	// Form sheet (Feedback) parts: heading, fields, checkboxes, footer status & buttons.
	formHeading: look({ inset: [0, 0, 0, 2], size: 14, weight: 600, foreground: "text" }),
	formInput: look({
		height: 13 * 1.3 + 16,
		inset: [8, 10, 8, 10],
		radius: 8,
		background: "card",
		foreground: "text",
		size: 13,
		leading: 1.3,
	}),
	formArea: look({
		height: 5 * 13 * 1.4 + 16,
		inset: [8, 10, 8, 10],
		radius: 8,
		background: "card",
		foreground: "text",
		size: 13,
		leading: 1.4,
	}),
	checkbox: look({
		layout: "row",
		gap: 8,
		inset: [4, 2, 4, 2],
		radius: 6,
		size: 12,
		foreground: "muted",
	}),
	checkboxBox: look({
		layout: "row",
		justify: "center",
		width: 14,
		height: 14,
		radius: 4,
		background: "card",
		foreground: "palette",
	}),
	checkboxLabel: look({ layout: "row", gap: 0 }),
	switchTrack: look({ layout: "row", width: 34, height: 20, radius: 10, padding: 2 }),
	switchKnob: look({ width: 16, height: 16, radius: 8, background: "card" }),
	formFoot: look({ layout: "row", gap: 8, inset: [2, 0, 0, 0] }),
	formStatus: look({ expand: true, size: 11.5, foreground: "muted" }),
	formButton: look({
		layout: "row",
		justify: "center",
		height: 30,
		inset: [0, 14, 0, 14],
		radius: 8,
		size: 13,
		weight: 500,
	}),
	// A row's own button, faint until the row is the keyboard's.
	rowAction: look({ layout: "row", justify: "center", width: 22, height: 22, radius: 6, hover: "line" }),
	column: look({ layout: "column", gap: 0 }),
	expand: look({ expand: true }),
	muted: look({ foreground: "muted" }),
	strong: look({ foreground: "text", weight: 700 }),
	iconOnly: look({ width: 28, height: 28, justify: "center", inset: [0, 0, 0, 0] }),
}

/**
 * A sheet's outer node, the overlay's layer: hidden unless open, and while it leaves faded by Core Animation
 * as one picture with what it held. False when `n` is no sheet.
 */
export function tesseraLayer(n: Node, a: Attributes) {
	if (tag(n) !== "sheet") return false
	if (!n.in("open")) a.hidden = "1"
	if (n.in("leaving") && option(n, "style") !== "card") a.pictureExit = "1"
	return true
}

const inDialog = (n: Node) => {
	for (let up: Node | undefined = n; up !== undefined; up = up.parent) if (tag(up) === "dialog") return true
	return false
}

/** A text node's own needs: the completion keeps every space, each one typed holding its place. */
export function tesseraText(n: Node, a: Attributes) {
	if (inTesseraPopover(n) || inDialog(n)) return
	if (tesseraSettingsText(n, a)) return
	const up = part(n.parent)
	if (up === "typed" || up === "rest") a.pre = "1"
	// What an empty list or callout alert banner says wraps, centred.
	if (
		up === "description" &&
		(tag(n.parent?.parent) === "emptyState" ||
			(tag(n.parent?.parent) === "banner" && option(n.parent?.parent, "style") !== "bar"))
	)
		a.wrap = a.centerText = "1"
	// An unpicked choice's words brighten under the pointer.
	if (up === "choice" && option(n.parent, "selected") === undefined) a.hoverColor = "ink-text"
}

/** The looks of the Tessera tags, over what `Panels.ts` gave the same nodes. */
export function tesseraStyle(n: Node, a: Attributes, size: Size, state: BrowserState | null = null) {
	if (inSwitcher(n) || inTesseraPopover(n) || inDialog(n)) return
	if (tesseraSettingsStyle(n, a, size, state)) return
	const { width: w, height: h } = size
	const p = part(n)
	const t = tag(n)
	// The scrim the sheet opens over, fading in and out.
	if (partOf(n, "backdrop", "sheet")) {
		Object.assign(a, { absolute: "1", left: "0", top: "0", width: "100%", height: "100%", fill: "scrim" })
		a.surfaceMotion = "scrim"
		return
	}
	if (partOf(n, "panel", "sheet")) return panel(n, a, w, h)
	// An icon-only button is square; the looks below make some of them smaller or round.
	if (t === "button" && option(n, "iconOnly") !== undefined) Object.assign(a, LOOK.iconOnly)
	if (t === "searchField" && option(n, "style") === "bare") Object.assign(a, LOOK.field)
	if (t === "searchField" || tag(n.parent) === "searchField") fieldPart(n, a)
	if (
		t === "list" &&
		(n.attrs.get("role") === "listbox" || (n.parent !== undefined && partOf(n.parent, "panel", "sheet")))
	) {
		Object.assign(a, LOOK.results, { scroll: "1", scrollMargin: "8", ruleTop: "ink-line", shrink: "1" })
		// Its first child is where `scrollTo({ to: "start" })` goes: with no row after it, it is not drawn.
		if (n.children.length <= 1) a.hidden = "1"
	}
	if (partOf(n, "start", "list")) Object.assign(a, { width: "0", height: "0" })
	if (t === "section") {
		Object.assign(a, LOOK.column)
		if (
			option(n, "style") === "list" &&
			n.parent?.children.find((child) => tag(child) === "section") !== n
		)
			Object.assign(a, { "margin-top": "8", "padding-top": "1", ruleTop: "ink-line" })
	}
	if (partOf(n, "title", "section") && option(n.parent, "style") === "eyebrow")
		Object.assign(a, LOOK.heading)
	if (partOf(n, "title", "section") && option(n.parent, "style") === "list")
		Object.assign(a, LOOK.listHeading)
	if (partOf(n, "content", "section")) Object.assign(a, LOOK.column)
	if (t === "item") Object.assign(a, LOOK.column)
	textLook(n, a)
	if (partOf(n, "control", "item") || part(n.parent) === "control" || part(n.parent?.parent) === "control")
		rowPart(n, a, w)
	if (partOf(n, "box", "searchField") || part(n.parent) === "box" || part(n.parent) === "completion")
		boxPart(n, a)
	if (t === "stack" && option(n, "axis") === "horizontal") {
		Object.assign(a, LOOK.row)
		if (option(n, "align") === "center") a.align = "center"
	} else if (t === "stack") {
		Object.assign(a, LOOK.column)
		if (option(n, "density") === "tight") a.gap = "2"
	}
	// A row straight in the sheet: a mod command's header over its frame, under a rule, where there is
	// no field; under a field, a band of settings over a rule; in a narrow form sheet, a header or footer.
	if (
		t === "stack" &&
		n.parent !== undefined &&
		partOf(n.parent, "panel", "sheet") &&
		option(n, "axis") === "horizontal"
	) {
		if (narrowSheet(n.parent)) {
			const isFirst = n.parent.children[0] === n
			if (isFirst) Object.assign(a, { justify: "between", gap: "12" })
			else Object.assign(a, LOOK.formFoot)
		} else if (fielded(n.parent)) Object.assign(a, LOOK.band, { ruleTop: "ink-line" })
		else Object.assign(a, LOOK.header, { ruleBottom: "ink-line" })
	}
	// A band's or form footer's label gives way to its controls.
	const band = n.parent
	const bandPanel = band?.parent
	const inFormRow =
		tag(band) === "stack" &&
		bandPanel !== undefined &&
		partOf(bandPanel, "panel", "sheet") &&
		narrowSheet(bandPanel)
	if (
		t === "text" &&
		tag(band) === "stack" &&
		bandPanel !== undefined &&
		partOf(bandPanel, "panel", "sheet") &&
		(fielded(bandPanel) || narrowSheet(bandPanel))
	) {
		if (inFormRow) Object.assign(a, LOOK.formStatus, { shrink: "1" })
		else Object.assign(a, { expand: "1", shrink: "1" })
	}
	if (t === "heading" && inFormRow) Object.assign(a, LOOK.formHeading)
	// A row's own button (`actions`): shown on the keyboard's row, its glyph faint until the pointer is on it.
	if (n.has("icon") && tag(n.parent) === "button" && option(n.parent?.parent, "ts-slot") === "actions")
		Object.assign(a, { width: "14", height: "14", color: "ink-muted", hoverColor: "ink-text" })
	if (
		t === "choiceGroup" ||
		tag(n.parent) === "choiceGroup" ||
		part(n.parent) === "choices" ||
		part(n.parent) === "choice"
	)
		choicePart(n, a)
	// Inline text fields (History's date filters) vs form fields (Feedback's title & details).
	const formField = n.parent !== undefined && partOf(n.parent, "panel", "sheet") && narrowSheet(n.parent)
	const formFieldPart =
		n.parent?.parent !== undefined &&
		partOf(n.parent.parent, "panel", "sheet") &&
		narrowSheet(n.parent.parent)
	if (t === "textField" && !formField) Object.assign(a, LOOK.bandField)
	if (t === "textField" && formField) Object.assign(a, LOOK.column)
	if (t === "textArea") Object.assign(a, LOOK.column)
	if ((partOf(n, "label", "textField") || partOf(n, "label", "textArea")) && formFieldPart) a.hidden = "1"
	if (partOf(n, "input", "textField")) {
		for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
		if (formFieldPart) {
			Object.assign(a, LOOK.formInput, {
				caret: "ink-accent",
				selection: "ink-accent",
				selectionInk: "ink-palette",
				placeholderInk: "ink-muted",
				shadows: "0 0 0 1 ink-line inset",
				focusShadows: "0 0 0 1 ink-accent inset;0 0 0 3 ink-accent@0.18",
			})
			if (option(n.parent, "autofocus") !== undefined) a.autofocus = "1"
			if (option(n.parent, "readOnly") !== undefined || option(n.parent, "disabled") !== undefined)
				a.opacity = "0.6"
		} else {
			Object.assign(a, LOOK.bandInput, {
				caret: "ink-accent",
				selection: "ink-accent",
				selectionInk: "ink-palette",
				placeholderInk: "ink-muted",
				focusRing: FOCUS_RING,
			})
			if (option(n.parent, "error") !== undefined) Object.assign(a, { ring: "#ff3b30", ringWidth: "1" })
		}
	}
	if (partOf(n, "input", "textArea")) {
		for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
		Object.assign(a, LOOK.formArea, {
			caret: "ink-accent",
			selection: "ink-accent",
			selectionInk: "ink-palette",
			placeholderInk: "ink-muted",
			shadows: "0 0 0 1 ink-line inset",
			focusShadows: "0 0 0 1 ink-accent inset;0 0 0 3 ink-accent@0.18",
			shrink: "1",
			minHeight: "96",
		})
		if (option(n.parent, "disabled") !== undefined) a.opacity = "0.6"
	}
	if (
		t === "toggle" ||
		tag(n.parent) === "toggle" ||
		part(n.parent) === "box" ||
		part(n.parent) === "label"
	)
		togglePart(n, a)
	if (
		t === "button" &&
		tag(band) === "stack" &&
		bandPanel !== undefined &&
		partOf(bandPanel, "panel", "sheet")
	) {
		if (fielded(bandPanel)) {
			for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
			delete a.press
			Object.assign(a, LOOK.bandButton, { hover: "ink-text@0.05", focusRing: FOCUS_RING })
			if (option(n, "selected") !== undefined) Object.assign(a, LOOK.segmentOn, { color: "ink-text" })
			if (option(n, "disabled") !== undefined) a.opacity = "0.45"
		} else if (narrowSheet(bandPanel)) {
			for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
			delete a.press
			const variant = option(n, "variant") ?? "primary"
			Object.assign(a, LOOK.formButton, { focusRing: FOCUS_RING })
			if (variant === "quiet") Object.assign(a, { color: "ink-muted", hover: "ink-key" })
			else if (variant === "primary")
				Object.assign(a, { fill: "ink-text", color: "ink-palette", hover: "ink-text@0.9" })
			else Object.assign(a, { fill: "ink-key", color: "ink-text", hover: "ink-text@0.05" })
			if (option(n, "disabled") !== undefined) a.opacity = "0.45"
		}
	}
	// What a list says when it has nothing or failed, under a rule; a `bar` banner sits inline in a row.
	if (t === "emptyState" || (t === "banner" && option(n, "style") !== "bar"))
		Object.assign(a, LOOK.empty, { ruleTop: "ink-line" })
	if (t === "banner" && option(n, "style") === "bar") {
		Object.assign(a, LOOK.formStatus, { shrink: "1" })
		if (option(n, "tone") === "danger") a.color = "#c4321f|#ff7a66"
	}
	if (t === "button" && option(n.parent, "ts-slot") === "actions" && tag(n.parent?.parent) === "banner") {
		for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
		Object.assign(a, LOOK.bandButton, {
			color: "ink-text",
			hover: "ink-text@0.05",
			focusRing: FOCUS_RING,
		})
	}
	// Mods' New Tab views, under a rule, scrolling past 185.
	if (t === "scroll" && n.parent !== undefined && partOf(n.parent, "panel", "sheet"))
		Object.assign(a, LOOK.mods, { ruleTop: "ink-line", maxHeight: "185", scroll: "1", shrink: "1" })
	// A round button at a field's end (a sheet's close), its glyph brightening under the pointer.
	if (
		tag(n) === "button" &&
		option(n, "circle") !== undefined &&
		option(n.parent, "ts-slot") === "trailing"
	) {
		for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
		delete a.press
		Object.assign(a, LOOK.close, { hover: "ink-text@0.05", pressScale: "0.96", focusRing: FOCUS_RING })
	}
	if (n.has("icon") && tag(n.parent) === "button" && option(n.parent, "circle") !== undefined)
		Object.assign(a, { color: "ink-muted", hoverColor: "ink-text", width: "18", height: "18" })
	if (t === "spacer") Object.assign(a, LOOK.expand)
}

/**
 * The palette's box, 18% of the window down and as tall as what it lists, up to 520; a mod's command, its
 * header over the box the manifest asked for, 600 wide and edge to edge.
 */
function panel(n: Node, a: Attributes, w: number, h: number) {
	if (narrowSheet(n)) {
		// A narrow form sheet (Feedback): 520 wide, 18% down, with padding and gap round its fields.
		const width = Math.max(1, Math.min(520, w - 48))
		Object.assign(a, nativeStyle({ ...card, padding: 14, gap: 10, radius: 18, width }, false))
		Object.assign(a, {
			absolute: "1",
			left: String((w - width) / 2),
			top: String(h * 0.18),
			maxHeight: String(Math.max(1, Math.min(520, h * 0.82 - 24))),
		})
	} else if (!fielded(n)) {
		// A mod's command has no field: its header, then its frame if it has one.
		const asked = Number(n.children.find((c) => c.has("mod-widget"))?.attrs.get("data-height"))
		const width = Math.min(600, Math.max(1, w - 16))
		const height = Math.min(48 + (Number.isFinite(asked) ? asked : 0), Math.max(1, h - 16))
		Object.assign(a, nativeStyle({ ...card, padding: 0, gap: 0, width, height }, false))
		Object.assign(a, {
			absolute: "1",
			left: String(8 + Math.max(0, Math.min((w - width) / 2 - 8, w - width - 16))),
			top: String(8 + Math.max(0, Math.min(h * 0.15 - 8, h - height - 16))),
		})
	} else {
		const width = Math.max(1, Math.min(640, w - 48))
		Object.assign(a, nativeStyle({ ...card, padding: 0, gap: 0, radius: 18, width }, false))
		Object.assign(a, {
			absolute: "1",
			left: String((w - width) / 2),
			top: String(h * 0.18),
			maxHeight: String(
				Math.max(
					1,
					Math.min(DETENT_LIMIT.get(option(n.parent, "detent") ?? "") ?? 520, h * 0.82 - 24),
				),
			),
		})
	}
	Object.assign(a, { panel: "1", clip: "1", surfaceMotion: "palette" })
}

/** Whether a sheet's panel holds a field: the palette and the sheets like it, not a mod's command. */
const fielded = (panel: Node | undefined) => panel?.children.some((c) => tag(c) === "searchField") === true
/** Whether a sheet's panel is a narrow form sheet (520 wide, like Feedback). */
const narrowSheet = (panel: Node | undefined) => option(panel?.parent, "width") === "narrow"
// How tall a field's sheet may grow, by its detent: the palette fits, the Archive is medium.
const DETENT_LIMIT = new Map([
	["fit", 520],
	["medium", 600],
	["large", 640],
])
// A sheet control's ring for the keyboard: 2 points of the muted ink, 2 out.
const FOCUS_RING = numberRow("focusRing", [2, 2], "ink-muted")

/** The field's glyph, its scope's pill, and what Tab would narrow to at its end. */
function fieldPart(n: Node, a: Attributes) {
	if (partOf(n, "icon", "searchField")) Object.assign(a, { color: "ink-muted", width: "18", height: "18" })
	// A site's pill in the site's colour, as Arc's; the Tabs and Actions pills in the accent.
	if (partOf(n, "token", "searchField"))
		Object.assign(a, LOOK.token, { fill: n.attrs.get("data-color") ?? "ink-accent", color: "#ffffff" })
	if (option(n, "ts-slot") === "trailing" && tag(n.parent) === "searchField") Object.assign(a, LOOK.hint)
	if (option(n, "ts-slot") === "leading" && tag(n.parent) === "searchField") Object.assign(a, LOOK.row)
	// The glyph a screen leads its field with, in the search glyph's place and colour.
	if (n.has("icon") && option(n.parent, "ts-slot") === "leading" && tag(n.parent?.parent) === "searchField")
		Object.assign(a, { color: "ink-muted", width: "18", height: "18" })
}

/** A segmented choice: its choices in a track, the picked one a card, the rest brightening on hover. */
function choicePart(n: Node, a: Attributes) {
	if (tag(n) === "choiceGroup") Object.assign(a, LOOK.row)
	if (partOf(n, "choices", "choiceGroup") && option(n.parent, "style") === "segmented")
		Object.assign(a, LOOK.track)
	if (part(n) === "choice" && part(n.parent) === "choices") {
		for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
		delete a.hover
		delete a.press
		Object.assign(a, LOOK.segment, { focusRing: FOCUS_RING })
		if (option(n, "selected") !== undefined) Object.assign(a, LOOK.segmentOn)
		else {
			delete a.fill
			Object.assign(a, { color: "ink-muted", hoverGroup: "1" })
		}
	}
	if (part(n) === "icon" && part(n.parent) === "choice") Object.assign(a, { width: "13", height: "13" })
}

/** A switch or checkbox toggle and its parts. */
function togglePart(n: Node, a: Attributes) {
	if (tag(n) === "toggle") {
		for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
		delete a.hover
		delete a.press
		const on = option(n, "checked") !== undefined
		if (option(n, "style") === "checkbox") {
			Object.assign(a, LOOK.checkbox, {
				shrink: "1",
				focusRing: numberRow("focusRing", [2, 1], "ink-accent"),
			})
		} else {
			Object.assign(a, LOOK.switchTrack, {
				fill: on ? "ink-accent" : "ink-line",
				justify: on ? "end" : "start",
				focusRing: FOCUS_RING,
			})
		}
		return
	}
	if (partOf(n, "box", "toggle")) {
		const on = option(n.parent, "checked") !== undefined
		Object.assign(
			a,
			LOOK.checkboxBox,
			on ? { fill: "ink-accent" } : { shadows: "0 0 0 1 ink-text@0.25|#ffffff40 inset" },
		)
		return
	}
	if (part(n) === "check" && part(n.parent) === "box") {
		Object.assign(a, { width: "10", height: "10" })
		return
	}
	if (partOf(n, "label", "toggle")) {
		Object.assign(a, LOOK.checkboxLabel, { shrink: "1" })
		return
	}
	if (part(n) === "description" && part(n.parent) === "label" && tag(n.parent?.parent) === "toggle") {
		Object.assign(a, { color: "ink-text@1", weight: "500" })
		return
	}
	if (partOf(n, "knob", "toggle")) Object.assign(a, LOOK.switchKnob)
}

/** The query's box: the input at the field's full height with no box of its own, the completion over it. */
function boxPart(n: Node, a: Attributes) {
	if (partOf(n, "box", "searchField")) {
		Object.assign(a, LOOK.box, { height: "100%", justify: "center", clip: "1" })
		return
	}
	if (partOf(n, "input", "searchField", "box")) {
		for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
		delete a.fill
		Object.assign(a, LOOK.input, {
			width: "100%",
			autofocus: "1",
			caret: "ink-accent",
			selection: "ink-accent",
			selectionInk: "ink-palette",
			placeholderInk: "ink-muted",
		})
		const completion = n.attrs.get("data-completion")
		if (completion) a.completion = completion
		// The keys the screen asks of it: ⌃J/K/N/P move its row (`fields.rs`, which then keeps them from the
		// field's own editing), the arrows do, and Tab narrows while there is a scope to narrow to. A field
		// taking ⌃ chords reports where it is, where an extension's popup hangs from.
		const keys = n.attrs.get("data-keys")?.split(" ") ?? []
		if (keys.some((key) => key.startsWith("ctrl+"))) Object.assign(a, { palette: "1", anchor: "1" })
		if (keys.includes("ArrowDown")) a.navigate = "1"
		if (keys.includes("Tab")) a.scope = "1"
		return
	}
	if (partOf(n, "completion", "searchField", "box")) {
		Object.assign(a, LOOK.completion, {
			absolute: "1",
			left: "0",
			top: "0",
			width: "100%",
			height: "100%",
			inert: "1",
		})
		return
	}
	if (part(n) === "typed") a.opacity = "0"
	if (part(n) === "rest") Object.assign(a, { fill: "ink-accent@0.3", shrink: "1" })
}

/** A row and what is in it: the keyboard's row lit, its glyphs, title, detail, trailing words and key caps. */
function rowPart(n: Node, a: Attributes, w: number) {
	if (partOf(n, "control", "item")) {
		if (n.attrs.get("role") === "option") {
			Object.assign(a, LOOK.control, { anchor: "1" })
			if (option(n.parent, "current") !== undefined)
				Object.assign(a, {
					fill: "ink-accent+ink-palette@0.16",
					ring: "ink-accent@0.15",
					ringWidth: "1",
				})
			else delete a.fill
		} else {
			Object.assign(a, LOOK.listControl)
			delete a.press
		}
		return
	}
	const control = part(n.parent) === "control" ? n.parent : n.parent?.parent
	const lit = option(control?.parent, "current") !== undefined
	// It keeps its width, up to 62% of the row inside its padding and the list's.
	if (part(n) === "title")
		Object.assign(a, { maxWidth: String((Math.min(640, w - 48) - 36) * 0.62), clip: "1" })
	if (part(n) === "detail") Object.assign(a, LOOK.detail)
	if (option(n, "ts-slot") === "trailing") Object.assign(a, LOOK.trailing, lit ? { color: "ink-text" } : {})
	if (option(n, "ts-slot") === "actions") Object.assign(a, LOOK.row)
	if (tag(n) === "button" && option(n.parent, "ts-slot") === "actions") {
		for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
		delete a.press
		Object.assign(a, LOOK.rowAction)
		if (!lit) a.opacity = "0"
	}
	// The lit row's hint is lit too, over the muted tone it was given.
	if (lit && option(n.parent, "ts-slot") === "trailing" && option(n, "tone") === "muted")
		a.color = "ink-text"
	if (part(n) === "shortcut") Object.assign(a, LOOK.keys)
	if (n.has("icon") || part(n) === "favicon" || n.has("favicon"))
		Object.assign(
			a,
			{ width: "18", height: "18" },
			n.has("icon") ? { color: lit ? "ink-text" : "ink-muted" } : {},
		)
	// A row's key caps: a size up from the other surfaces' caps, with an edge and a lip.
	if (n.tag === "kbd" && part(n.parent) === "shortcut")
		Object.assign(a, LOOK.cap, {
			minWidth: "22",
			fill: lit ? "ink-card" : "ink-text@0.04",
			color: lit ? "ink-text" : "ink-muted",
			ring: "ink-line",
			ringWidth: "1",
			lip: "ink-line",
		})
}

/** A text's options: its tone, its weight, whether it truncates, and a key cap (`role` `kbd`). */
function textLook(n: Node, a: Attributes) {
	if (tag(n) !== "text") return
	if (option(n, "tone") === "muted") Object.assign(a, LOOK.muted)
	if (option(n, "strong") !== undefined) Object.assign(a, LOOK.strong)
	if (option(n, "truncate") !== undefined) Object.assign(a, { shrink: "1", clip: "1" })
	if (option(n, "role") === "kbd") Object.assign(a, LOOK.kbd, { minWidth: "18" })
}
