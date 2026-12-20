/**
 * The Tessera controls' looks on Rune, resolved declaratively from `BarkDesign.ts` via
 * scoped `.theme(...)` (`palette`, `formSheet`, `settings`), co-located `.style(...)`,
 * primitive (`data-ts`), part (`data-ts-part`), and state (`data-*`).
 */
import type { BrowserState } from "@bark/protocol"
import type { AnyTheme, PrimitiveStateKey } from "@mapletechlabs/tessera/style"
import { controlStyles, formSheetStyles, paletteStyles, panelStyles, resolveStyle } from "./BarkDesign.ts"
import type { Node } from "./Host.ts"
import { tag, part, partOf, option, ownerOf } from "./TesseraParts.ts"
import { panelFrame, rowTitleWidth } from "../design/Palette.ts"
import { tesseraSettingsStyle, tesseraSettingsText } from "./TesseraSettings.ts"

type Attributes = Record<string, string>
interface Size {
	readonly width: number
	readonly height: number
}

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

/**
 * A sheet's outer node, the overlay's layer: hidden unless open, and while it leaves faded by Core Animation
 * as one picture with what it held. False when `n` is no sheet.
 */
export function tesseraLayer(n: Node, a: Attributes) {
	if (tag(n) !== "sheet") return false
	if (!n.in("open")) a.hidden = "1"
	if (n.in("leaving") && option(n, "appearance") !== "card") a.pictureExit = "1"
	return true
}

/** A text node's own needs: the completion keeps every space, each one typed holding its place. */
export function tesseraText(n: Node, a: Attributes) {
	const themeName = n.style?.themeName
	if (themeName === "settings") {
		tesseraSettingsText(n, a)
		return
	}
	if (themeName !== "palette" && themeName !== "formSheet") return
	const up = part(n.parent)
	if (up === "typed" || up === "rest") a.pre = "1"
	// What an empty list or callout alert banner says wraps, centred.
	if (
		up === "description" &&
		(tag(n.parent?.parent) === "emptyState" ||
			(tag(n.parent?.parent) === "banner" && option(n.parent?.parent, "appearance") !== "bar"))
	)
		a.wrap = a.centerText = "1"
	// An unpicked choice's words brighten under the pointer.
	if (up === "choice" && option(n.parent, "selected") === undefined) a.hoverColor = "ink-text"
}

/** The looks of the Tessera controls under `palette`, `formSheet`, and `settings` themes. */
export function tesseraStyle(n: Node, a: Attributes, size: Size, state: BrowserState | null = null) {
	const theme = n.style?.theme
	const themeName = n.style?.themeName
	if (themeName === "settings") {
		tesseraSettingsStyle(n, a, size, state)
		return
	}
	if (themeName !== "palette" && themeName !== "formSheet") return

	const form = themeName === "formSheet"
	const { width: w, height: h } = size
	const t = tag(n)

	// Sheet backdrop & panel (dynamic viewport placement over declarative style).
	if (partOf(n, "backdrop", "sheet")) {
		Object.assign(a, resolveStyle(paletteStyles.sheetBackdrop, { theme }))
		return
	}
	if (partOf(n, "panel", "sheet")) {
		panel(n, a, w, h, form, theme)
		return
	}

	// Explicit Tessera `.style(...)` attached directly on containers / actions (`paletteStyles.band`,
	// `paletteStyles.header`, `paletteStyles.bannerAction`, `paletteStyles.formHeader`, etc.).
	if (n.tsStyle !== undefined && t !== "text" && t !== "sheet") {
		Object.assign(a, resolveStyle(n.tsStyle, { theme }))
		return
	}

	// Search field & completion parts.
	if (
		t === "searchField" ||
		tag(n.parent) === "searchField" ||
		partOf(n, "input", "searchField", "box") ||
		partOf(n, "completion", "searchField", "box") ||
		part(n.parent) === "completion" ||
		(n.has("icon") &&
			option(n.parent, "ts-slot") === "leading" &&
			tag(n.parent?.parent) === "searchField")
	) {
		searchFieldPart(n, a, theme)
		return
	}

	// List & scroll anchor.
	if (t === "list") {
		Object.assign(a, resolveStyle(paletteStyles.list, { theme }))
		// Its first child is where `scrollTo({ to: "start" })` goes: with no row after it, it is not drawn.
		if (n.children.length <= 1) a.hidden = "1"
		return
	}
	if (partOf(n, "start", "list")) {
		Object.assign(a, resolveStyle(paletteStyles.listStart, { theme }))
		return
	}

	// Section & headings.
	if (t === "section") {
		const styleName = option(n, "appearance") ?? "default"
		const subsequent =
			styleName === "list" && n.parent?.children.find((child) => tag(child) === "section") !== n
		Object.assign(
			a,
			resolveStyle(paletteStyles.section({ subsequent: subsequent || undefined }), { theme }),
		)
		return
	}
	if (partOf(n, "title", "section")) {
		const raw = option(n.parent, "appearance")
		const styleName = raw === "eyebrow" || raw === "list" ? raw : "default"
		Object.assign(a, resolveStyle(paletteStyles.sectionTitle({ style: styleName }), { theme }))
		return
	}
	if (partOf(n, "content", "section")) {
		Object.assign(a, resolveStyle(paletteStyles.sectionContent, { theme }))
		return
	}

	// List item & its row parts (control, title, detail, trailing, actions, shortcut, kbd, glyphs).
	if (t === "item") {
		Object.assign(a, resolveStyle(paletteStyles.item, { theme }))
		return
	}
	if (
		partOf(n, "control", "item") ||
		part(n.parent) === "control" ||
		part(n.parent?.parent) === "control" ||
		(n.has("icon") && tag(n.parent) === "button" && option(n.parent?.parent, "ts-slot") === "actions")
	) {
		rowPart(n, a, w, theme)
		return
	}

	// Segmented choice group.
	if (
		t === "choiceGroup" ||
		tag(n.parent) === "choiceGroup" ||
		part(n.parent) === "choices" ||
		part(n.parent) === "choice"
	) {
		choicePart(n, a, theme)
		return
	}

	// TextField & TextArea (History band fields vs Feedback form fields via `formSheet` theme).
	if (t === "textField") {
		Object.assign(a, resolveStyle(form ? formSheetStyles.textField : controlStyles.textField, { theme }))
		return
	}
	if (partOf(n, "label", "textField")) {
		Object.assign(
			a,
			resolveStyle(form ? formSheetStyles.textFieldLabel : controlStyles.textFieldLabel, { theme }),
		)
		return
	}
	if (partOf(n, "input", "textField")) {
		const disabled =
			option(n.parent, "readOnly") !== undefined || option(n.parent, "disabled") !== undefined
		const invalid = option(n.parent, "error") !== undefined
		const s = form
			? formSheetStyles.textFieldInput
			: controlStyles.textFieldInput({ invalid: invalid || undefined })
		Object.assign(a, resolveStyle(s, { theme, states: disabled ? ["disabled"] : undefined }))
		if (option(n.parent, "autofocus") !== undefined) a.autofocus = "1"
		return
	}
	if (t === "textArea") {
		Object.assign(a, resolveStyle(controlStyles.textArea, { theme }))
		return
	}
	if (partOf(n, "label", "textArea")) {
		Object.assign(a, resolveStyle(controlStyles.textAreaLabel, { theme }))
		return
	}
	if (partOf(n, "input", "textArea")) {
		const disabled = option(n.parent, "disabled") !== undefined
		Object.assign(
			a,
			resolveStyle(controlStyles.textAreaInput, {
				theme,
				states: disabled ? ["disabled"] : undefined,
			}),
		)
		return
	}

	// Toggle (switch or checkbox).
	if (
		t === "toggle" ||
		tag(n.parent) === "toggle" ||
		part(n.parent) === "box" ||
		part(n.parent) === "label"
	) {
		togglePart(n, a, theme)
		return
	}

	// Buttons (band buttons, form buttons, close circle button, icon-only).
	if (t === "button") {
		const states: PrimitiveStateKey[] = []
		if (option(n, "selected") !== undefined) states.push("selected")
		if (option(n, "disabled") !== undefined || n.attrs.has("disabled")) states.push("disabled")
		if (form) {
			const raw = option(n, "variant")
			const variant = raw === "quiet" || raw === "secondary" ? raw : "primary"
			Object.assign(
				a,
				resolveStyle(formSheetStyles.button({ variant }), {
					theme,
					states: states.length ? states : undefined,
				}),
			)
		} else {
			const iconOnly = option(n, "iconOnly") !== undefined
			const circle = option(n, "circle") !== undefined
			Object.assign(
				a,
				resolveStyle(
					controlStyles.button({
						iconOnly: iconOnly || undefined,
						circle: circle || undefined,
					}),
					{ theme, states: states.length ? states : undefined },
				),
			)
		}
		return
	}
	if (n.has("icon") && tag(n.parent) === "button" && option(n.parent, "circle") !== undefined) {
		Object.assign(a, resolveStyle(controlStyles.buttonIcon({ circle: true }), { theme }))
		return
	}

	// Banner & EmptyState.
	if (t === "banner") {
		const styleName = option(n, "appearance") === "bar" ? "bar" : "callout"
		const tone = option(n, "tone") === "danger" ? "danger" : "neutral"
		Object.assign(a, resolveStyle(controlStyles.banner({ style: styleName, tone }), { theme }))
		return
	}
	if (t === "emptyState") {
		Object.assign(a, resolveStyle(controlStyles.emptyState, { theme }))
		return
	}

	// Scroll, Stack, Heading, Text, Spacer.
	if (t === "scroll") {
		Object.assign(a, resolveStyle(controlStyles.scroll, { theme }))
		return
	}
	if (t === "stack") {
		const axis = option(n, "axis") === "horizontal" ? "horizontal" : "vertical"
		const rawAlign = option(n, "align")
		const align =
			rawAlign === "center" || rawAlign === "start" || rawAlign === "end" ? rawAlign : "stretch"
		const rawDensity = option(n, "density")
		const density = rawDensity === "tight" || rawDensity === "relaxed" ? rawDensity : "regular"
		Object.assign(a, resolveStyle(controlStyles.stack({ axis, align, density }), { theme }))
		return
	}
	if (t === "heading") {
		Object.assign(a, resolveStyle(form ? formSheetStyles.heading : controlStyles.heading, { theme }))
		return
	}
	if (t === "text") {
		assignText(n, a, theme)
		if (n.tsStyle !== undefined) Object.assign(a, resolveStyle(n.tsStyle, { theme }))
		return
	}
	if (t === "spacer") {
		Object.assign(a, resolveStyle(controlStyles.spacer, { theme }))
	}
}

/**
 * The palette's box, 18% of the window down and as tall as what it lists, up to its detent;
 * a narrow form sheet (Feedback), 520 wide with inner padding; or a mod's command sheet, 600 wide.
 */
function panel(n: Node, a: Attributes, w: number, h: number, form: boolean, theme: AnyTheme | undefined) {
	const command = n.parent?.tsStyle === panelStyles.paletteCommandPanel
	Object.assign(
		a,
		resolveStyle(command ? panelStyles.paletteCommandPanel : paletteStyles.sheetPanel, { theme }),
	)
	const frame = panelFrame(w, h, form, option(n.parent, "detent"), option(n, "command-height"))
	a.absolute = "1"
	a.width = String(frame.width)
	a.top = String(frame.top)
	a.left = String(frame.left)
	a.gap = form ? "10" : "0"
	if (frame.height !== undefined) {
		a.height = String(frame.height)
		a.radius = "14"
	} else {
		a.maxHeight = String(frame.maxHeight)
	}
	if (form) {
		a["padding-top"] = a["padding-right"] = a["padding-bottom"] = a["padding-left"] = "14"
	}
}

/** The search field's glyph, token pill, input, completion overlay, and leading/trailing slots. */
function searchFieldPart(n: Node, a: Attributes, theme: AnyTheme | undefined) {
	if (tag(n) === "searchField") {
		const styleName = option(n, "appearance") === "bare" ? "bare" : "default"
		Object.assign(a, resolveStyle(paletteStyles.searchField({ style: styleName }), { theme }))
		return
	}
	if (partOf(n, "icon", "searchField")) {
		Object.assign(a, resolveStyle(paletteStyles.searchIcon, { theme }))
		return
	}
	if (partOf(n, "token", "searchField")) {
		Object.assign(a, resolveStyle(paletteStyles.searchToken, { theme }))
		const custom = n.attrs.get("data-color")
		if (custom !== undefined) a.fill = custom
		return
	}
	if (option(n, "ts-slot") === "trailing" && tag(n.parent) === "searchField") {
		Object.assign(a, resolveStyle(paletteStyles.searchTrailing, { theme }))
		return
	}
	if (option(n, "ts-slot") === "leading" && tag(n.parent) === "searchField") {
		Object.assign(a, resolveStyle(paletteStyles.searchLeading, { theme }))
		return
	}
	if (
		n.has("icon") &&
		option(n.parent, "ts-slot") === "leading" &&
		tag(n.parent?.parent) === "searchField"
	) {
		Object.assign(a, resolveStyle(paletteStyles.searchLeadingIcon, { theme }))
		return
	}
	if (partOf(n, "box", "searchField")) {
		Object.assign(a, resolveStyle(paletteStyles.searchBox, { theme }))
		return
	}
	if (partOf(n, "input", "searchField", "box")) {
		Object.assign(a, resolveStyle(paletteStyles.searchInput, { theme }))
		const completion = n.attrs.get("data-completion")
		if (completion) a.completion = completion
		const keys = n.attrs.get("data-keys")?.split(" ") ?? []
		if (keys.some((key) => key.startsWith("ctrl+"))) Object.assign(a, { palette: "1", anchor: "1" })
		if (keys.includes("ArrowDown")) a.navigate = "1"
		if (keys.includes("Tab")) a.scope = "1"
		return
	}
	if (partOf(n, "completion", "searchField", "box")) {
		Object.assign(a, resolveStyle(paletteStyles.searchCompletion, { theme }))
		return
	}
	if (part(n) === "typed") {
		Object.assign(a, resolveStyle(paletteStyles.searchTyped, { theme }))
		return
	}
	if (part(n) === "rest") {
		Object.assign(a, resolveStyle(paletteStyles.searchRest, { theme }))
	}
}

/** A segmented choice: its choices in a track, the picked one a card, the rest brightening on hover. */
function choicePart(n: Node, a: Attributes, theme: AnyTheme | undefined) {
	if (tag(n) === "choiceGroup") {
		Object.assign(a, resolveStyle(controlStyles.choiceGroup, { theme }))
		return
	}
	if (partOf(n, "choices", "choiceGroup") && option(n.parent, "appearance") === "segmented") {
		Object.assign(a, resolveStyle(controlStyles.choiceGroupChoices, { theme }))
		return
	}
	if (part(n) === "choice" && part(n.parent) === "choices") {
		const selected = option(n, "selected") !== undefined
		Object.assign(
			a,
			resolveStyle(controlStyles.choiceGroupChoice, {
				theme,
				states: selected ? ["selected"] : undefined,
			}),
		)
		return
	}
	if (part(n) === "icon" && part(n.parent) === "choice") {
		Object.assign(a, resolveStyle(controlStyles.choiceGroupIcon, { theme }))
	}
}

/** A switch or checkbox toggle and its parts. */
function togglePart(n: Node, a: Attributes, theme: AnyTheme | undefined) {
	const owner = ownerOf(n, "toggle", 2)
	const styleName = option(owner, "appearance") === "checkbox" ? "checkbox" : "switch"
	const checked = option(owner, "checked") !== undefined
	if (tag(n) === "toggle") {
		Object.assign(
			a,
			resolveStyle(controlStyles.toggle({ style: styleName, checked: checked || undefined }), {
				theme,
			}),
		)
		return
	}
	const p = part(n)
	if (p === "box")
		Object.assign(a, resolveStyle(controlStyles.toggleBox({ checked: checked || undefined }), { theme }))
	else if (p === "check") Object.assign(a, resolveStyle(controlStyles.toggleCheck, { theme }))
	else if (p === "label") Object.assign(a, resolveStyle(controlStyles.toggleLabel, { theme }))
	else if (p === "description") Object.assign(a, resolveStyle(controlStyles.toggleDescription, { theme }))
	else if (p === "knob") Object.assign(a, resolveStyle(controlStyles.toggleKnob, { theme }))
}

/** A row and what is in it: the keyboard's row lit, its glyphs, title, detail, trailing words and key caps. */
function rowPart(n: Node, a: Attributes, w: number, theme: AnyTheme | undefined) {
	const control = partOf(n, "control", "item")
		? n
		: part(n.parent) === "control"
			? n.parent
			: part(n.parent?.parent) === "control"
				? n.parent?.parent
				: part(n.parent?.parent?.parent) === "control"
					? n.parent?.parent?.parent
					: undefined
	const kind = control?.attrs.get("role") === "option" ? "option" : "list"
	const current = option(control?.parent, "current") !== undefined

	const slot = rowSlot(n, control)
	if (slot) {
		const styleMap = {
			control: paletteStyles.itemControl({ kind, current: current || undefined }),
			title: paletteStyles.itemTitle,
			detail: paletteStyles.itemDetail,
			trailing: paletteStyles.itemTrailing({ current: current || undefined }),
			actions: paletteStyles.itemActions,
			shortcut: paletteStyles.itemShortcut,
			kbd: paletteStyles.itemKbd({ current: current || undefined }),
			glyph: paletteStyles.itemGlyph({ current: current || undefined }),
			favicon: paletteStyles.itemFavicon,
			rowAction: paletteStyles.itemRowAction({ current: current || undefined }),
			rowActionIcon: paletteStyles.itemRowActionIcon,
		} as const
		Object.assign(a, resolveStyle(styleMap[slot], { theme }))
		if (slot === "title") a.maxWidth = String(rowTitleWidth(w))
		return
	}
	if (tag(n) === "text") {
		assignText(n, a, theme)
		const tone = option(n, "tone")
		// The lit row's hint is lit too, over the muted tone it was given.
		if (current && option(n.parent, "ts-slot") === "trailing" && tone === "muted") a.color = "ink-text"
	}
}

function rowSlot(n: Node, control: Node | undefined) {
	if (n === control) return "control" as const
	const p = part(n)
	if (p === "title" || p === "detail") return p
	const slot = option(n, "ts-slot")
	if (slot === "trailing" || slot === "actions") return slot
	if (tag(n) === "button" && option(n.parent, "ts-slot") === "actions") return "rowAction" as const
	if (n.has("icon") && tag(n.parent) === "button" && option(n.parent?.parent, "ts-slot") === "actions")
		return "rowActionIcon" as const
	if (p === "shortcut") return "shortcut" as const
	if (n.tag === "kbd" && part(n.parent) === "shortcut") return "kbd" as const
	if (n.has("icon")) return "glyph" as const
	if (p === "favicon" || n.has("favicon")) return "favicon" as const
	return undefined
}

function assignText(n: Node, a: Attributes, theme: AnyTheme | undefined) {
	const rawTone = option(n, "tone")
	const tone = rawTone === "muted" || rawTone === "danger" ? rawTone : "default"
	const rawRole = option(n, "role")
	const textRole = rawRole === "caption" || rawRole === "kbd" ? rawRole : "body"
	const strong = option(n, "strong") !== undefined
	const truncate = option(n, "truncate") !== undefined
	Object.assign(
		a,
		resolveStyle(
			controlStyles.text({
				tone,
				role: textRole,
				strong: strong || undefined,
				truncate: truncate || undefined,
			}),
			{ theme },
		),
	)
}
