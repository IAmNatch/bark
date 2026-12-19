/**
 * The Tessera tags' looks on Rune, resolved declaratively from `BarkDesign.ts` by active Tessera
 * surface (`palette`, `formSheet`, `settings`), primitive (`data-ts`), part (`data-ts-part`),
 * semantic role (`data-ts-role`), and state (`data-*`).
 */
import type { BrowserState } from "@bark/protocol"
import type { State } from "@mapletechlabs/tessera/style"
import { resolveForRune, resolveRole } from "./BarkDesign.ts"
import type { Node } from "./Host.ts"
import { tesseraSettingsStyle, tesseraSettingsText } from "./TesseraSettings.ts"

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
const roleOf = (n: Node | undefined) => n?.attrs.get("data-ts-role")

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
	if (n.in("leaving") && option(n, "style") !== "card") a.pictureExit = "1"
	return true
}

/** A text node's own needs: the completion keeps every space, each one typed holding its place. */
export function tesseraText(n: Node, a: Attributes) {
	const surface = n.style?.surface
	if (surface === "settings") {
		tesseraSettingsText(n, a)
		return
	}
	if (surface !== "palette" && surface !== "formSheet") return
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

/** The looks of the Tessera tags on `palette`, `formSheet`, and `settings` surfaces. */
export function tesseraStyle(n: Node, a: Attributes, size: Size, state: BrowserState | null = null) {
	const surface = n.style?.surface
	if (surface === "settings") {
		tesseraSettingsStyle(n, a, size, state)
		return
	}
	if (surface !== "palette" && surface !== "formSheet") return

	const { width: w, height: h } = size
	const t = tag(n)
	const role = roleOf(n)

	// Sheet backdrop & panel (dynamic viewport placement over declarative card recipe).
	if (partOf(n, "backdrop", "sheet")) {
		Object.assign(a, resolveForRune({ target: "sheet", part: "backdrop", surface }))
		return
	}
	if (partOf(n, "panel", "sheet")) {
		panel(n, a, w, h, surface)
		return
	}

	// Semantic roles stamped on containers / actions (`palette.band`, `palette.header`, `palette.bannerAction`,
	// `formSheet.header`, `formSheet.footer`, `formSheet.status`).
	if (role !== undefined && t !== "text") {
		Object.assign(a, resolveRole(role, { surface }))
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
		searchFieldPart(n, a, surface)
		return
	}

	// List & scroll anchor.
	if (t === "list") {
		Object.assign(a, resolveForRune({ target: "list", surface }))
		// Its first child is where `scrollTo({ to: "start" })` goes: with no row after it, it is not drawn.
		if (n.children.length <= 1) a.hidden = "1"
		return
	}
	if (partOf(n, "start", "list")) {
		Object.assign(a, resolveForRune({ target: "list", part: "start", surface }))
		return
	}

	// Section & headings.
	if (t === "section") {
		const style = option(n, "style") ?? "default"
		const subsequent =
			style === "list" && n.parent?.children.find((child) => tag(child) === "section") !== n
		Object.assign(
			a,
			resolveForRune({
				target: "section",
				surface,
				options: { style },
				flags: subsequent ? ["subsequent"] : undefined,
			}),
		)
		return
	}
	if (partOf(n, "title", "section")) {
		Object.assign(
			a,
			resolveForRune({
				target: "section",
				part: "title",
				surface,
				options: { style: option(n.parent, "style") ?? "default" },
			}),
		)
		return
	}
	if (partOf(n, "content", "section")) {
		Object.assign(a, resolveForRune({ target: "section", part: "content", surface }))
		return
	}

	// List item & its row parts (control, title, detail, trailing, actions, shortcut, kbd, glyphs).
	if (t === "item") {
		Object.assign(a, resolveForRune({ target: "item", surface }))
		return
	}
	if (
		partOf(n, "control", "item") ||
		part(n.parent) === "control" ||
		part(n.parent?.parent) === "control" ||
		(n.has("icon") && tag(n.parent) === "button" && option(n.parent?.parent, "ts-slot") === "actions")
	) {
		rowPart(n, a, w, surface)
		return
	}

	// Segmented choice group.
	if (
		t === "choiceGroup" ||
		tag(n.parent) === "choiceGroup" ||
		part(n.parent) === "choices" ||
		part(n.parent) === "choice"
	) {
		choicePart(n, a, surface)
		return
	}

	// TextField & TextArea (History band fields vs Feedback form fields via `surface`).
	if (t === "textField") {
		Object.assign(a, resolveForRune({ target: "textField", surface }))
		return
	}
	if (partOf(n, "label", "textField")) {
		Object.assign(a, resolveForRune({ target: "textField", part: "label", surface }))
		return
	}
	if (partOf(n, "input", "textField")) {
		const states: State[] = []
		if (option(n.parent, "error") !== undefined) states.push("invalid")
		if (option(n.parent, "readOnly") !== undefined || option(n.parent, "disabled") !== undefined)
			states.push("disabled")
		Object.assign(
			a,
			resolveForRune({
				target: "textField",
				part: "input",
				surface,
				states: states.length ? states : undefined,
			}),
		)
		if (option(n.parent, "autofocus") !== undefined) a.autofocus = "1"
		return
	}
	if (t === "textArea") {
		Object.assign(a, resolveForRune({ target: "textArea", surface }))
		return
	}
	if (partOf(n, "label", "textArea")) {
		Object.assign(a, resolveForRune({ target: "textArea", part: "label", surface }))
		return
	}
	if (partOf(n, "input", "textArea")) {
		const disabled = option(n.parent, "disabled") !== undefined
		Object.assign(
			a,
			resolveForRune({
				target: "textArea",
				part: "input",
				surface,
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
		togglePart(n, a, surface)
		return
	}

	// Buttons (band buttons, form buttons, close circle button, icon-only).
	if (t === "button") {
		const flags: string[] = []
		if (option(n, "iconOnly") !== undefined) flags.push("iconOnly")
		if (option(n, "circle") !== undefined) flags.push("circle")
		const states: State[] = []
		if (option(n, "selected") !== undefined) states.push("selected")
		if (option(n, "disabled") !== undefined || n.attrs.has("disabled")) states.push("disabled")
		const variant = option(n, "variant")
		Object.assign(
			a,
			resolveForRune({
				target: "button",
				surface,
				options: variant !== undefined ? { variant } : undefined,
				flags: flags.length ? flags : undefined,
				states: states.length ? states : undefined,
			}),
		)
		return
	}
	if (n.has("icon") && tag(n.parent) === "button" && option(n.parent, "circle") !== undefined) {
		Object.assign(a, resolveForRune({ target: "button", part: "icon", surface, flags: ["circle"] }))
		return
	}

	// Banner & EmptyState.
	if (t === "banner") {
		const style = option(n, "style") === "bar" ? "bar" : "callout"
		const tone = option(n, "tone") === "danger" ? "danger" : "neutral"
		Object.assign(a, resolveForRune({ target: "banner", surface, options: { style, tone } }))
		return
	}
	if (t === "emptyState") {
		Object.assign(a, resolveForRune({ target: "emptyState", surface }))
		return
	}

	// Scroll, Stack, Heading, Text, Spacer.
	if (t === "scroll") {
		Object.assign(a, resolveForRune({ target: "scroll", surface }))
		return
	}
	if (t === "stack") {
		const options: Record<string, string> = {}
		options.axis = option(n, "axis") === "horizontal" ? "horizontal" : "vertical"
		const align = option(n, "align")
		const density = option(n, "density")
		if (align !== undefined) options.align = align
		if (density !== undefined) options.density = density
		Object.assign(a, resolveForRune({ target: "stack", surface, options }))
		return
	}
	if (t === "heading") {
		Object.assign(a, resolveForRune({ target: "heading", surface }))
		return
	}
	if (t === "text") {
		const options: Record<string, string> = {}
		const tone = option(n, "tone")
		const textRole = option(n, "role")
		if (tone !== undefined) options.tone = tone
		if (textRole !== undefined) options.role = textRole
		const flags: string[] = []
		if (option(n, "strong") !== undefined) flags.push("strong")
		if (option(n, "truncate") !== undefined) flags.push("truncate")
		Object.assign(
			a,
			resolveForRune({
				target: "text",
				surface,
				options,
				flags: flags.length ? flags : undefined,
			}),
		)
		if (role !== undefined) Object.assign(a, resolveRole(role, { surface }))
		return
	}
	if (t === "spacer") {
		Object.assign(a, resolveForRune({ target: "spacer", surface }))
	}
}

/**
 * The palette's box, 18% of the window down and as tall as what it lists, up to its detent;
 * a narrow form sheet (Feedback), 520 wide with inner padding; or a mod's command sheet, 600 wide.
 */
function panel(n: Node, a: Attributes, w: number, h: number, surface: string) {
	Object.assign(a, resolveForRune({ target: "sheet", part: "panel", surface }))
	if (surface === "formSheet") {
		const width = Math.max(1, Math.min(520, w - 48))
		Object.assign(a, {
			width: String(width),
			"padding-top": "14",
			"padding-right": "14",
			"padding-bottom": "14",
			"padding-left": "14",
			gap: "10",
			absolute: "1",
			left: String((w - width) / 2),
			top: String(h * 0.18),
			maxHeight: String(Math.max(1, Math.min(520, h * 0.82 - 24))),
		})
	} else if (n.children.some((c) => roleOf(c) === "palette.header")) {
		// A mod's command sheet: its header over the frame the manifest asked for.
		const asked = Number(n.children.find((c) => c.has("mod-widget"))?.attrs.get("data-height"))
		const width = Math.min(600, Math.max(1, w - 16))
		const height = Math.min(48 + (Number.isFinite(asked) ? asked : 0), Math.max(1, h - 16))
		Object.assign(a, {
			width: String(width),
			height: String(height),
			radius: "14",
			gap: "0",
			absolute: "1",
			left: String(8 + Math.max(0, Math.min((w - width) / 2 - 8, w - width - 16))),
			top: String(8 + Math.max(0, Math.min(h * 0.15 - 8, h - height - 16))),
		})
	} else {
		const width = Math.max(1, Math.min(640, w - 48))
		Object.assign(a, {
			width: String(width),
			gap: "0",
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
}

// How tall a field's sheet may grow, by its detent: the palette fits, the Archive is medium.
const DETENT_LIMIT = new Map([
	["fit", 520],
	["medium", 600],
	["large", 640],
])

/** The search field's glyph, token pill, input, completion overlay, and leading/trailing slots. */
function searchFieldPart(n: Node, a: Attributes, surface: string) {
	if (tag(n) === "searchField") {
		Object.assign(
			a,
			resolveForRune({
				target: "searchField",
				surface,
				options: { style: option(n, "style") ?? "default" },
			}),
		)
		return
	}
	if (partOf(n, "icon", "searchField")) {
		Object.assign(a, resolveForRune({ target: "searchField", part: "icon", surface }))
		return
	}
	if (partOf(n, "token", "searchField")) {
		Object.assign(a, resolveForRune({ target: "searchField", part: "token", surface }))
		const custom = n.attrs.get("data-color")
		if (custom !== undefined) a.fill = custom
		return
	}
	if (option(n, "ts-slot") === "trailing" && tag(n.parent) === "searchField") {
		Object.assign(a, resolveForRune({ target: "searchField", part: "trailing", surface }))
		return
	}
	if (option(n, "ts-slot") === "leading" && tag(n.parent) === "searchField") {
		Object.assign(a, resolveForRune({ target: "searchField", part: "leading", surface }))
		return
	}
	if (
		n.has("icon") &&
		option(n.parent, "ts-slot") === "leading" &&
		tag(n.parent?.parent) === "searchField"
	) {
		Object.assign(a, resolveForRune({ target: "searchField", part: "leadingIcon", surface }))
		return
	}
	if (partOf(n, "box", "searchField")) {
		Object.assign(a, resolveForRune({ target: "searchField", part: "box", surface }))
		return
	}
	if (partOf(n, "input", "searchField", "box")) {
		Object.assign(a, resolveForRune({ target: "searchField", part: "input", surface }))
		const completion = n.attrs.get("data-completion")
		if (completion) a.completion = completion
		const keys = n.attrs.get("data-keys")?.split(" ") ?? []
		if (keys.some((key) => key.startsWith("ctrl+"))) Object.assign(a, { palette: "1", anchor: "1" })
		if (keys.includes("ArrowDown")) a.navigate = "1"
		if (keys.includes("Tab")) a.scope = "1"
		return
	}
	if (partOf(n, "completion", "searchField", "box")) {
		Object.assign(a, resolveForRune({ target: "searchField", part: "completion", surface }))
		return
	}
	if (part(n) === "typed") {
		Object.assign(a, resolveForRune({ target: "searchField", part: "typed", surface }))
		return
	}
	if (part(n) === "rest") {
		Object.assign(a, resolveForRune({ target: "searchField", part: "rest", surface }))
	}
}

/** A segmented choice: its choices in a track, the picked one a card, the rest brightening on hover. */
function choicePart(n: Node, a: Attributes, surface: string) {
	if (tag(n) === "choiceGroup") {
		Object.assign(a, resolveForRune({ target: "choiceGroup", surface }))
		return
	}
	if (partOf(n, "choices", "choiceGroup") && option(n.parent, "style") === "segmented") {
		Object.assign(a, resolveForRune({ target: "choiceGroup", part: "choices", surface }))
		return
	}
	if (part(n) === "choice" && part(n.parent) === "choices") {
		const selected = option(n, "selected") !== undefined
		Object.assign(
			a,
			resolveForRune({
				target: "choiceGroup",
				part: "choice",
				surface,
				states: selected ? ["selected"] : undefined,
			}),
		)
		return
	}
	if (part(n) === "icon" && part(n.parent) === "choice") {
		Object.assign(a, resolveForRune({ target: "choiceGroup", part: "icon", surface }))
	}
}

/** A switch or checkbox toggle and its parts. */
function togglePart(n: Node, a: Attributes, surface: string) {
	const owner =
		tag(n) === "toggle"
			? n
			: tag(n.parent) === "toggle"
				? n.parent
				: tag(n.parent?.parent) === "toggle"
					? n.parent?.parent
					: undefined
	const style = option(owner, "style") === "checkbox" ? "checkbox" : "switch"
	const states: ReadonlyArray<State> | undefined =
		option(owner, "checked") !== undefined ? ["checked"] : undefined
	if (tag(n) === "toggle") {
		Object.assign(a, resolveForRune({ target: "toggle", surface, options: { style }, states }))
		return
	}
	const p = part(n)
	if (p === "box" || p === "check" || p === "label" || p === "description" || p === "knob") {
		Object.assign(a, resolveForRune({ target: "toggle", part: p, surface, options: { style }, states }))
	}
}

/** A row and what is in it: the keyboard's row lit, its glyphs, title, detail, trailing words and key caps. */
function rowPart(n: Node, a: Attributes, w: number, surface: string) {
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
	const lit = option(control?.parent, "current") !== undefined
	const states: ReadonlyArray<State> | undefined = lit ? ["current"] : undefined

	if (n === control) {
		Object.assign(
			a,
			resolveForRune({ target: "item", part: "control", surface, options: { kind }, states }),
		)
		return
	}
	if (part(n) === "title") {
		Object.assign(
			a,
			resolveForRune({ target: "item", part: "title", surface, options: { kind }, states }),
			{
				maxWidth: String((Math.min(640, w - 48) - 36) * 0.62),
			},
		)
		return
	}
	if (part(n) === "detail") {
		Object.assign(
			a,
			resolveForRune({ target: "item", part: "detail", surface, options: { kind }, states }),
		)
		return
	}
	if (option(n, "ts-slot") === "trailing") {
		Object.assign(
			a,
			resolveForRune({ target: "item", part: "trailing", surface, options: { kind }, states }),
		)
		return
	}
	if (option(n, "ts-slot") === "actions") {
		Object.assign(
			a,
			resolveForRune({ target: "item", part: "actions", surface, options: { kind }, states }),
		)
		return
	}
	if (tag(n) === "button" && option(n.parent, "ts-slot") === "actions") {
		Object.assign(
			a,
			resolveForRune({ target: "item", part: "rowAction", surface, options: { kind }, states }),
		)
		return
	}
	if (n.has("icon") && tag(n.parent) === "button" && option(n.parent?.parent, "ts-slot") === "actions") {
		Object.assign(
			a,
			resolveForRune({ target: "item", part: "rowActionIcon", surface, options: { kind }, states }),
		)
		return
	}
	if (part(n) === "shortcut") {
		Object.assign(
			a,
			resolveForRune({ target: "item", part: "shortcut", surface, options: { kind }, states }),
		)
		return
	}
	if (n.tag === "kbd" && part(n.parent) === "shortcut") {
		Object.assign(a, resolveForRune({ target: "item", part: "kbd", surface, options: { kind }, states }))
		return
	}
	if (n.has("icon") || part(n) === "favicon" || n.has("favicon")) {
		const p = n.has("icon") ? "glyph" : "favicon"
		Object.assign(a, resolveForRune({ target: "item", part: p, surface, options: { kind }, states }))
		return
	}
	if (tag(n) === "text") {
		const options: Record<string, string> = {}
		const tone = option(n, "tone")
		const textRole = option(n, "role")
		if (tone !== undefined) options.tone = tone
		if (textRole !== undefined) options.role = textRole
		const flags: string[] = []
		if (option(n, "strong") !== undefined) flags.push("strong")
		if (option(n, "truncate") !== undefined) flags.push("truncate")
		Object.assign(
			a,
			resolveForRune({
				target: "text",
				surface,
				options,
				flags: flags.length ? flags : undefined,
			}),
		)
		// The lit row's hint is lit too, over the muted tone it was given.
		if (lit && option(n.parent, "ts-slot") === "trailing" && tone === "muted") a.color = "ink-text"
	}
}
