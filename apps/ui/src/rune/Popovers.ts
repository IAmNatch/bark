/**
 * What floats on the web's site surface: the site controls with their boost section, the permission
 * and sign-in prompts under the address, Bark's own menus and the find bar.
 *
 * Visual tokens and recipes are resolved declaratively from `BarkDesign.ts` across surfaces
 * `findBar`, `promptPopover`, and `popovers`. Dynamic anchor/viewport geometry (`hungBox`,
 * `site-arrow`, `bark-menu`) and live state hooks (`boost-switch`, `site-row` blocked/on) stay here.
 */
import type { BrowserState } from "@bark/protocol"
import type { State } from "@mapletechlabs/tessera/style"
import { MENU_MARGIN, MENU_ROW_HEIGHT, MENU_WIDTH } from "../menu-nav.ts"
import { isMac } from "../keys.ts"
import { addressAnchor } from "../top-bar.ts"
import { FIND_BAR_HEIGHT, FIND_BAR_WIDTH, resolveForRune, resolveRole } from "./BarkDesign.ts"
import type { Node } from "./Host.ts"
import { nativeStyle, type ShellStyle } from "./Styles.ts"
import { numberRow } from "./Wire.ts"

type Size = { width: number; height: number }
type Attrs = Record<string, string>

/** `.site-layer`'s `--site-width`, and the permission and sign-in prompts' (`.prompt-layer`). */
const SITE_WIDTH = 304
const PROMPT_WIDTH = 320
/** `--site-arrow-height`: how far the arrow stands over the panel. Its glyph is 36 by 15. */
const ARROW_HEIGHT = 14
const ARROW_WIDTH = 36
/** `.find-bar`: 340 by 44, 16 into the view the shell fits round it (`findBounds`). */
const FIND_BAR = { left: 16, top: 16, width: FIND_BAR_WIDTH, height: FIND_BAR_HEIGHT }

/**
 * Where a panel hangs under the point its arrow starts from, as `.site-layer` places it: centred on
 * the point but 8 from the window's sides, 3 under the arrow's tip, and no taller than leaves 12 at
 * the window's foot. `arrow` is where the tip is, along the panel's own top edge.
 */
export const hungBox = (x: number, bottom: number, width: number, window: Size, rise = ARROW_HEIGHT) => {
	const left = Math.max(8, Math.min(x - width / 2, window.width - width - 8))
	const top = bottom + rise + 3
	return { left, top, maxHeight: Math.max(1, window.height - top - 12), arrow: x - left }
}

/** The point a popover's arrow starts from: the sliders button's foot, or the address for a prompt. */
/** Where a popover hangs from: the point under its arrow's tip, and whether the arrow shows. */
type Hang = { readonly x: number; readonly bottom: number; readonly detached: boolean }

/**
 * Where a Little Arc's permission prompt hangs (`?view=little-prompt`): centred near the top of its view,
 * which lies over the page under the toolbar, with no arrow, since nothing in a Little Arc says what it
 * asks about.
 */
export const littlePromptHang = (width: number): Hang => ({
	x: width / 2,
	bottom: 8 - ARROW_HEIGHT - 3,
	detached: true,
})

const hangOf = (popover: Node, state: BrowserState, width: number): Hang => {
	const overlay = state.overlay
	if (popover.has("prompt-popover") || overlay?._tag !== "SiteControls") return addressAnchor(state, width)
	const { anchor } = overlay
	return { x: anchor.x + anchor.width / 2, bottom: anchor.y + anchor.height, detached: false }
}

// `input::placeholder` and `input::selection`, which every field of the web shares, and the caret
// in the field's own ink.
export const FIELD_INKS = {
	placeholderInk: "ink-muted",
	caret: "ink-text",
	selection: "ink-accent",
	selectionInk: "ink-palette",
}

// Class -> BarkDesign semantic role name for non-Tessera popovers (SiteControls, Boost, BarkMenu).
const CLASS_ROLES = new Map<string, string>(
	Object.entries({
		"site-popover": "site.panel",
		"site-actions": "site.actions",
		"site-action": "site.action",
		"site-scroll": "site.scroll",
		"site-heading": "site.heading",
		"site-extensions": "site.extensions",
		"site-tile": "site.tile",
		"site-pin": "site.pin",
		"site-row": "site.row",
		"site-row-icon": "site.rowIcon",
		"site-row-text": "site.rowText",
		"site-row-title": "site.rowTitle",
		"site-row-state": "site.rowState",
		"site-zoom": "site.zoom",
		"site-round": "site.round",
		"site-footer": "site.footer",
		"site-secure": "site.secure",
		"boost-heading": "boost.heading",
		"boost-switch": "boost.switch",
		"boost-settings": "boost.settings",
		"boost-setting": "boost.setting",
		"boost-setting-label": "boost.settingLabel",
		"boost-chips": "boost.chips",
		"boost-chip": "boost.chip",
		"boost-font": "boost.font",
		"boost-row-button": "boost.rowButton",
		"boost-code": "boost.code",
		"boost-code-header": "boost.codeHeader",
		"boost-code-title": "boost.codeTitle",
		"boost-code-label": "boost.codeLabel",
		"boost-code-note": "boost.codeNote",
		"boost-code-buttons": "boost.codeButtons",
		"boost-text-button": "boost.textButton",
		"boost-code-field": "boost.codeField",
		"bark-menu": "menu.panel",
		"bark-menu-row": "barkMenu.row",
		"bark-menu-check": "barkMenu.check",
		"bark-menu-label": "barkMenu.label",
		"bark-menu-header": "barkMenu.header",
		"bark-menu-rule": "barkMenu.rule",
	}),
)

const MAC_SITE_ROLES = new Map([
	...CLASS_ROLES,
	["site-action", "site.macAction"],
	["site-heading", "site.macHeading"],
	["site-row-icon", "site.macIcon"],
	["site-row-title", "site.macTitle"],
	["site-row-state", "site.macState"],
	["site-secure", "site.macSecure"],
])

// Non-Tessera HTML controls inside SiteControls / BarkMenu arrive with `Panels.ts` generic button/field attrs.
const CONTROLS = new Set(["button", "input", "textarea", "hr"])
const BOX = [
	"axis",
	"align",
	"justify",
	"gap",
	"width",
	"height",
	"radius",
	"fill",
	"fillEnd",
	"hover",
	"press",
	"shadow",
	"grow",
	...["padding", "margin"].flatMap((edge) =>
		["top", "right", "bottom", "left"].map((side) => edge + "-" + side),
	),
]

// A glyph's side in each non-Tessera popover part that sets one; 16 elsewhere.
const GLYPHS: readonly (readonly [part: string, side: string])[] = [
	["site-action", "18"],
	["site-row-icon", "18"],
	["site-pin", "12"],
	["bark-menu-check", "14"],
	["bark-menu-row", "14"],
]

// The face a font chip shows its sample in (`.font-*`); a text takes its parent's.
const FACES: readonly (readonly [name: string, face: Attrs])[] = [
	["font-serif", { family: "serif" }],
	["font-mono", { family: "mono", size: "13" }],
	["font-rounded", { family: "rounded" }],
	["font-original", { italic: "1", weight: "500" }],
]
const faceOf = (n: Node) => FACES.find(([name]) => n.has(name))?.[1]

const inPopover = (n: Node) => {
	for (let up = n.parent; up; up = up.parent) if (up.has("site-popover")) return true
	return false
}

const within = (n: Node, name: string) => {
	for (let up = n.parent, depth = 0; up && depth < 6; up = up.parent, depth++) if (up.has(name)) return up
	return undefined
}

const tsTag = (n: Node | undefined) => n?.attrs.get("data-ts")
const tsPart = (n: Node | undefined) => n?.attrs.get("data-ts-part")
const tsOption = (n: Node | undefined, name: string) => n?.attrs.get(`data-${name}`)
const roleOf = (n: Node | undefined) => n?.attrs.get("data-ts-role")

/** Whether `n` sits inside a Tessera popover (`findBar` or `promptPopover`). */
export const inTesseraPopover = (n: Node): boolean =>
	n.style?.surface === "findBar" || n.style?.surface === "promptPopover"

const surface: ShellStyle = { background: "sheet", shadow: "site" }

export function popoverStyle(
	n: Node,
	a: Attrs,
	{ width: w, height: h }: Size,
	state: BrowserState | null,
	/** Where the prompt hangs, when not from the main window's address bar. */
	promptHang?: Hang,
): void {
	const parent = n.parent
	const activeSurface = n.style?.surface

	if (n.tag === "text") {
		if (parent?.has("boost-font")) Object.assign(a, faceOf(parent))
		if (parent?.has("site-row-state")) a.wrap = "1"
		if (
			parent?.has("prompt-frame") ||
			roleOf(parent) === "prompt.frame" ||
			(activeSurface === "promptPopover" &&
				tsTag(parent) === "text" &&
				tsOption(parent, "tone") === "muted")
		)
			Object.assign(a, { wrap: "1", anywhere: "1" })
		return
	}

	const classes = n.style?.classes ?? []
	const has = (name: string) => classes.includes(name)
	const style = (s: ShellStyle) => Object.assign(a, nativeStyle(s, false))
	const disabled = n.attrs.has("disabled")

	// 1. Declarative Tessera Find Bar (`surface: "findBar"` — ZERO imperative resets)
	if (activeSurface === "findBar") {
		if (has("find-bar")) {
			Object.assign(a, resolveRole("findBar.bar", { surface: "findBar" }))
			return
		}
		const t = tsTag(n)
		const p = tsPart(n)
		if (t === "searchField") {
			Object.assign(a, resolveForRune({ target: "searchField", surface: "findBar" }))
			return
		}
		if (p === "icon" && tsTag(parent) === "searchField") {
			Object.assign(a, resolveForRune({ target: "searchField", part: "icon", surface: "findBar" }))
			return
		}
		if (p === "box" && tsTag(parent) === "searchField") {
			Object.assign(a, resolveForRune({ target: "searchField", part: "box", surface: "findBar" }))
			return
		}
		if (p === "input" && tsPart(parent) === "box") {
			Object.assign(a, resolveForRune({ target: "searchField", part: "input", surface: "findBar" }))
			return
		}
		if (tsOption(n, "ts-slot") === "trailing") {
			Object.assign(a, resolveForRune({ target: "searchField", part: "trailing", surface: "findBar" }))
			return
		}
		if (t === "banner") {
			Object.assign(a, resolveForRune({ target: "banner", surface: "findBar" }))
			return
		}
		if (p === "description" && tsTag(parent) === "banner") {
			Object.assign(a, resolveForRune({ target: "banner", part: "description", surface: "findBar" }))
			return
		}
		if (t === "button") {
			Object.assign(
				a,
				resolveForRune({
					target: "button",
					surface: "findBar",
					states: disabled ? ["disabled"] : undefined,
				}),
			)
			return
		}
		if (has("icon") && tsTag(parent) === "button") {
			const parentDisabled = parent?.attrs.has("disabled") === true
			Object.assign(
				a,
				resolveForRune({
					target: "button",
					part: "icon",
					surface: "findBar",
					states: parentDisabled ? ["disabled"] : undefined,
				}),
			)
		}
		return
	}

	// 2. Declarative Tessera Permission & Sign-In Prompts (`surface: "promptPopover"` — ZERO imperative resets)
	if (activeSurface === "promptPopover") {
		if (has("site-popover") && state) {
			const hang = promptHang ?? hangOf(n, state, w)
			const box = hungBox(hang.x, hang.bottom, PROMPT_WIDTH, { width: w, height: h })
			style({ ...surface, width: PROMPT_WIDTH, radius: 18, inset: [16, 16, 16, 16] })
			Object.assign(a, {
				absolute: "1",
				left: String(box.left),
				top: String(box.top),
				maxHeight: String(box.maxHeight),
				panel: "1",
				pivot: numberRow("pivot", [box.arrow / PROMPT_WIDTH, 0]),
				rise: String(ARROW_HEIGHT),
			})
			return
		}
		if (has("site-arrow") && parent && state) {
			const hang = promptHang ?? hangOf(parent, state, w)
			if (hang.detached) a.hidden = "1"
			Object.assign(a, {
				absolute: "1",
				left: String(
					hungBox(hang.x, hang.bottom, PROMPT_WIDTH, { width: w, height: h }).arrow -
						ARROW_WIDTH / 2,
				),
				top: String(-ARROW_HEIGHT),
				width: String(ARROW_WIDTH),
				height: String(ARROW_HEIGHT + 1),
				glyph: "site-arrow",
				color: "sheet",
				line: "rule",
				inert: "1",
			})
			return
		}
		const role = roleOf(n)
		if (role !== undefined) {
			Object.assign(a, resolveRole(role, { surface: "promptPopover" }))
			if (role === "prompt.buttons") a.columns = String(Math.max(1, n.children.length))
			return
		}
		const t = tsTag(n)
		const p = tsPart(n)
		if (t === "stack") {
			Object.assign(a, { axis: "column", gap: "0" })
			return
		}
		if (t === "frame" && tsOption(n, "surface") === "tile") {
			Object.assign(a, resolveForRune({ target: "frame", surface: "promptPopover" }))
			return
		}
		if (has("icon") && parent?.attrs.has("data-ext") && tsTag(parent?.parent) === "frame") {
			a.width = a.height = "18"
			return
		}
		if (t === "text" && tsOption(n, "strong") !== undefined) {
			a.weight = "700"
			return
		}
		if (t === "button") {
			const variant = tsOption(n, "variant") === "secondary" ? "secondary" : "primary"
			Object.assign(
				a,
				resolveForRune({
					target: "button",
					surface: "promptPopover",
					options: { variant },
					states: disabled ? ["disabled"] : undefined,
				}),
			)
			return
		}
		if (t === "textField") {
			Object.assign(a, resolveForRune({ target: "textField", surface: "promptPopover" }))
			return
		}
		if (p === "label" && tsTag(parent) === "textField") {
			Object.assign(a, resolveForRune({ target: "textField", part: "label", surface: "promptPopover" }))
			return
		}
		if (p === "input" && tsTag(parent) === "textField") {
			Object.assign(a, resolveForRune({ target: "textField", part: "input", surface: "promptPopover" }))
		}
		return
	}

	// 3. Non-Tessera HTML popovers (SiteControls, Boost, BarkMenu) — backed by `BarkDesign` roles
	if (activeSurface !== undefined) return
	const states: ReadonlyArray<State> | undefined = disabled ? ["disabled"] : undefined
	const mac = isMac(state)
	const roles = mac ? MAC_SITE_ROLES : CLASS_ROLES
	let mine = false
	for (const name of classes) {
		const roleName = roles.get(name)
		if (roleName === undefined) continue
		if (!mine && CONTROLS.has(n.tag)) for (const key of BOX) delete a[key]
		mine = true
		Object.assign(a, resolveRole(roleName, { surface: "popovers", states }))
	}
	if (n.tag === "button" && !has("site-row") && inPopover(n) && a.focusRing === undefined)
		a.focusRing = numberRow("focusRing", [2, 2], "focus")

	if (has("site-popover") && state) {
		const hang = hangOf(n, state, w)
		// A solid SVG arrow cannot join the edge of AppKit glass. Keep the same
		// anchor and bring the panel up to a six-point gap beneath the button.
		const rise = mac ? 3 : ARROW_HEIGHT
		const box = hungBox(hang.x, hang.bottom, SITE_WIDTH, { width: w, height: h }, rise)
		style({ ...surface, width: SITE_WIDTH, radius: 18, inset: [14, 14, 12, 14] })
		Object.assign(a, {
			absolute: "1",
			left: String(box.left),
			top: String(box.top),
			maxHeight: String(box.maxHeight),
			panel: "1",
			pivot: numberRow("pivot", [box.arrow / SITE_WIDTH, 0]),
			rise: String(rise),
		})
	}
	if (has("site-arrow") && parent && state) {
		const hang = hangOf(parent, state, w)
		if (mac || hang.detached) a.hidden = "1"
		Object.assign(a, {
			absolute: "1",
			left: String(
				hungBox(hang.x, hang.bottom, SITE_WIDTH, { width: w, height: h }).arrow - ARROW_WIDTH / 2,
			),
			top: String(-ARROW_HEIGHT),
			width: String(ARROW_WIDTH),
			height: String(ARROW_HEIGHT + 1),
			glyph: "site-arrow",
			color: "sheet",
			line: "rule",
			inert: "1",
		})
	}
	if (mac && has("site-row") && parent?.has("site-settings"))
		Object.assign(a, resolveRole("site.macSetting"))
	if (mac && has("site-row-text") && parent?.parent?.has("site-settings"))
		Object.assign(a, resolveRole("site.macSettingText"))
	if (has("site-action")) {
		const tip = n.attrs.get("data-tip")
		if (tip !== undefined) a.title = tip
		if (has("done")) {
			a.color = "ink-accent"
			if (tip !== undefined) a.hint = tip
		}
	}
	if (n.tag === "section" && parent?.has("site-scroll"))
		a.enter = String([25, 50][parent.children.indexOf(n)] ?? 0)
	if (has("site-extension")) a.hoverGroup = "1"
	if (has("site-pin") && !has("pinned")) a.reveal = "0.5"
	if (n.tag === "img" && parent?.has("site-tile")) style({ width: 20, height: 20 })
	if (has("site-row") && n.tag === "button" && !disabled) a.hover = "tile"
	if (has("site-row-icon") || has("site-row-state")) {
		const line = within(n, "site-row")
		const icon = has("site-row-icon")
		if (line?.has("blocked")) {
			a.color = "blocked"
			if (icon && !mac) a.fill = "blocked@0.18"
		} else if (icon && line?.has("on")) {
			if (mac) a.color = "ink-accent"
			else Object.assign(a, { fill: "on", color: "on-glyph" })
		}
	}
	if (has("site-secure") && has("insecure")) Object.assign(a, { fill: "blocked@0.14", color: "blocked" })

	if (has("boost-switch")) {
		const on = has("on")
		Object.assign(a, {
			switch: on ? "on" : "off",
			switchSize: "36 22 3",
			switchTrack: "well",
			switchOn: "on",
			switchKnob: on ? "on-glyph" : "sheet",
		})
	}
	if (has("boost-settings") && has("off")) a.opacity = "0.5"
	if (has("boost-chip") && has("chosen")) {
		Object.assign(a, { fill: "on", color: "on-glyph" })
		delete a.hover
	}
	if (has("boost-font")) Object.assign(a, faceOf(n))
	if (has("boost-text-button")) {
		if (has("danger")) a.color = "blocked"
		if (has("primary")) {
			Object.assign(a, { fill: "on", color: "on-glyph" })
			delete a.hover
		}
	}

	if (has("bark-menu")) {
		const top = Number(n.attrs.get("data-top"))
		style({
			...surface,
			width: MENU_WIDTH,
			height: Number(n.attrs.get("data-height")),
			padding: 5,
			radius: 12,
		})
		Object.assign(a, {
			absolute: "1",
			left: n.attrs.get("data-left") ?? "0",
			top: String(top),
			maxHeight: String(Math.max(1, h - top - MENU_MARGIN)),
			panel: "1",
			scroll: "1",
			gap: "0",
		})
	}
	if (has("bark-menu-row") && has("highlighted") && !disabled) a.fill = "tile-hover"
	if (has("icon-chevron-right") && parent?.has("bark-menu-row")) a.opacity = "0.6"

	if (has("icon") && parent) {
		if (parent.has("site-tile") && !parent.attrs.has("disabled")) a.hoverColor = "ink-text"
		const side =
			mac && (parent.has("site-action") || parent.has("site-row-icon"))
				? "16"
				: GLYPHS.find(([part]) => parent.has(part))?.[1]
		if (side !== undefined) a.width = a.height = side
		if (parent.has("site-pin")) a.turn = "35"
	}
}
