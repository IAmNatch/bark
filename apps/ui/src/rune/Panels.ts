import { type BrowserState, CONTENT_INSET, pageTopOf, LITTLE_ARC_TOOLBAR_HEIGHT } from "@bark/protocol"
import { MENU_WIDTH, MENU_MARGIN, MENU_ROW_HEIGHT, MENU_SEPARATOR_HEIGHT } from "../menu-nav.ts"
import { welcomeStyle } from "./Welcome.ts"
import type { Node } from "./Host.ts"
import { nativeStyle, type ShellStyle } from "./Styles.ts"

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
	hover: "hover",
	press: "pressed",
}
const tool: ShellStyle = { ...button, width: 28, justify: "center", inset: undefined }
const card: ShellStyle = { background: "palette", radius: 14, shadow: true, padding: 10, gap: 6 }
const secondary: ShellStyle = { foreground: "muted", font: "small" }
const recipes = new Map<string, ShellStyle>()
function group(names: string, style: ShellStyle) {
	for (const name of names.split(" ")) recipes.set(name, style)
}
group("little-arc-toolbar", {
	...row,
	height: LITTLE_ARC_TOOLBAR_HEIGHT,
	inset: [0, 8, 0, 0],
	gap: 3,
	windowDrag: true,
})
group("little-arc-page little-arc-said", { ...row, justify: "center" })
group("little-arc-toast", {
	...row,
	justify: "center",
	font: "label",
	height: 26,
	radius: 8,
	inset: [0, 12, 0, 10],
	background: "field",
})
group("little-arc-open peek-open settings-button prompt-button", { ...button, background: "field" })
group("little-arc-keys new-menu-shortcut palette-keys", { ...row, gap: 2, ...secondary })
group(
	"little-arc-site palette-input palette-title new-menu-title bark-menu-label peek-heading site-row-text site-secure te-themes te-wave settings-panel settings-row-text dl-text spacer",
	{ expand: true },
)
group(
	"little-arc-address peek-address site-row-state palette-detail palette-hint settings-row-detail dl-detail",
	secondary,
)
group("palette-field", { ...row, height: 46, inset: [0, 8, 0, 8] })
group("palette-results site-scroll settings-content dl-list arc-list", { expand: true, gap: 2 })
group("palette-row settings-section", { ...button, height: 36, gap: 9 })
group("new-menu-row", { ...button, height: 30, gap: 9 })
group("bark-menu-row", { ...button, height: MENU_ROW_HEIGHT })
group("bark-menu-check", { width: 16 })
group("bark-menu-header site-heading palette-heading settings-group-title", {
	...secondary,
	height: 22,
	justify: "center",
})
group(
	"site-actions site-footer site-zoom prompt-buttons te-modes te-row te-themes te-pad-buttons te-dials settings-segmented settings-row-control settings-panel-head dl-header dl-open arc-footer arc-header arc-card-head feedback-foot feedback-head icon-picker-title mod-titlebar",
	row,
)
group("peek-header", { ...row, height: 44, inset: [0, 8, 0, 12] })
group("site-tile", {
	...button,
	expand: true,
	height: 52,
	layout: "column",
	justify: "center",
	align: "center",
	background: "field",
	font: "small",
})
group("site-row", { ...button, height: 38 })
group("site-round te-mode te-pad-button te-page find-button icon-choice settings-icon-button dl-round", tool)
group("te-pad", { height: 198, radius: 10 })
group("te-pad-buttons te-modes", { ...row, gap: 1, background: "palette", radius: 8 })
group("te-theme", { width: 32, height: 32 })
group("te-swatch", {
	width: 30,
	height: 30,
	radius: 15,
	background: "field",
	justify: "center",
	align: "center",
})
group("te-theme-delete", {
	width: 14,
	height: 14,
	radius: 7,
	background: "palette",
	justify: "center",
	align: "center",
})
group("te-dial", { width: 38, height: 38, justify: "center" })
group("te-row te-dials", { ...row, height: 38 })
group("settings-nav", { width: 178, fullHeight: true, gap: 6 })
group("settings-group settings-card arc-card sign-in-fields", {
	padding: 8,
	gap: 5,
	background: "field",
	radius: 10,
})
group("settings-row", { ...row, inset: [6, 6, 6, 6] })
group("settings-panel-title peek-title prompt-text", { font: "heading" })
group("settings-switch", {
	width: 34,
	height: 21,
	radius: 11,
	background: "pressed",
	layout: "row",
	padding: 3,
})
group("settings-switch-knob", { width: 15, height: 15, radius: 8, background: "palette" })
group("find-bar", { ...row, background: "palette", radius: 10, padding: 4, fullHeight: true })

const clamp = (value: number, limit: number) => Math.max(0, Math.min(value, limit))
export function panelStyle(
	n: Node,
	a: Record<string, string>,
	{ width: w, height: h }: Size,
	state: BrowserState | null,
) {
	const has = (name: string) => n.has(name)
	const get = (name: string) => n.attrs.get(name)
	const style = (s: ShellStyle) => Object.assign(a, nativeStyle(s, false))
	const at = (x: number, y: number) => Object.assign(a, { absolute: "1", left: String(x), top: String(y) })
	const full = () => Object.assign(a, { width: "100%", height: "100%" })
	if (welcomeStyle(n, a, w, h, state)) return
	const fraction = get("data-fraction")
	if (fraction !== undefined) {
		style({ height: 5, radius: 3, background: "line" })
		a.progress = String(Number(fraction) * 100)
	}
	const overlay = state?.overlay
	const anchor = overlay && "anchor" in overlay ? overlay.anchor : null
	function panel(width: number, height: number, x = (w - width) / 2, y = (h - height) / 2) {
		const cw = Math.min(width, Math.max(1, w - 16)),
			ch = Math.min(height, Math.max(1, h - 16))
		style({ ...card, width: cw, height: ch })
		a.panel = "1"
		at(8 + clamp(x - 8, w - cw - 16), 8 + clamp(y - 8, h - ch - 16))
	}
	if (has("overlay") || has("little-arc") || has("mod-window")) {
		full()
		if (has("overlay")) delete a.fill
		return
	}
	if (n.parent?.has("overlay")) {
		a.layer = "1"
		at(0, 0)
		full()
		if (!n.children.length || has("leaving") || (has("palette-layer") && !has("open"))) a.hidden = "1"
		return
	}
	if (
		has("backdrop") ||
		has("palette-completion") ||
		has("site-arrow") ||
		has("te-glow") ||
		has("settings-measure") ||
		has("te-wave-track") ||
		has("te-wave-line") ||
		n.attrs.has("hidden") ||
		(has("little-arc-page") && n.parent?.has("saying")) ||
		(has("little-arc-said") && !n.parent?.has("saying"))
	) {
		a.hidden = "1"
		return
	}
	if (n.tag === "button" && !has("icon-button")) style(button)
	for (const name of n.style?.classes ?? []) {
		const recipe = recipes.get(name)
		if (recipe) style(recipe)
	}
	if (n.tag === "text") {
		for (const prop of ["color", "size", "weight", "tracking"]) {
			const v = n.parent?.item?.attrs[prop]
			if (v) a[prop] = v
		}
	}
	if (n.tag === "hr") {
		delete a.grow
		style({ height: 1, margin: [3, 0, 3, 0] })
	}
	if (n.tag === "kbd") style({ ...secondary, padding: 3, radius: 4, background: "field" })
	if (
		has("highlighted") ||
		has("selected") ||
		get("aria-pressed") === "true" ||
		get("aria-selected") === "true"
	)
		a.fill = "ink-pressed"
	if (get("aria-checked") === "true" && has("settings-switch")) {
		a.fill = "ink-accent"
		a.justify = "end"
	}
	if (has("settings-panel-title")) a.grow = "1"
	if (has("settings-segment") && a.fill) a.color = "ink-palette"
	if (has("settings-group")) delete a.fill
	if (has("settings-range")) style({ ...row, width: 180 })
	if (n.tag === "option" && n.parent) {
		const selected = n.parent.attrs.get("value") === get("value")
		const open = n.parent.attrs.has("expanded")
		style({ ...button, width: 146, background: selected ? "pressed" : "field" })
		if (!selected && !open) a.hidden = "1"
		a.option = "1"
		a.label = n.label()
	}
	if (has("prompt-card")) style({ gap: 8 })
	if (has("prompt-buttons")) a.justify = "end"
	if (has("site-row") && n.tag !== "button") {
		delete a.hover
		delete a.press
	}
	if (has("te-dials")) a.gap = "18"
	if (
		has("palette-backdrop") ||
		has("site-backdrop") ||
		has("te-outside") ||
		has("dl-outside") ||
		has("bark-menu-backdrop") ||
		has("peek-scrim")
	) {
		at(0, 0)
		full()
		if (has("palette-backdrop") || has("peek-scrim")) a.fill = "#00000032"
	}
	if (has("arc-sheet")) {
		panel(580, 450)
		a.scroll = "1"
	}
	if (has("arc-scrim")) {
		at(0, 0)
		full()
		a.fill = "#00000032"
	}
	if (has("palette")) {
		if (has("settings")) {
			panel(820, 610)
			style({ layout: "row", align: "stretch" })
			a.scroll = "1"
		} else panel(600, has("feedback") ? 410 : 470, (w - 600) / 2, h * 0.15)
	}
	if (has("new-menu")) {
		const height = 12 + n.children.reduce((sum, c) => sum + (c.tag === "hr" ? 7 : 30), 0)
		panel(254, height, (anchor?.x ?? 0) - 222, (anchor?.y ?? h) - height - 6)
		a.gap = "0"
		style({ padding: 6 })
		a.scroll = "1"
	}
	if (has("bark-menu")) {
		panel(MENU_WIDTH, Number(get("data-height")), Number(get("data-left")), Number(get("data-top")))
		a.maxHeight = String(Math.max(1, h - Number(a.top) - MENU_MARGIN))
		a.gap = "0"
		style({ padding: 5 })
		a.scroll = "1"
	}
	if (has("bark-menu-header")) a.height = "26"
	if (has("bark-menu-rule")) a.height = String(MENU_SEPARATOR_HEIGHT - 6)
	if (has("site-action") || has("site-round")) a.anchor = "1"
	if (has("site-popover")) {
		panel(
			344,
			has("prompt-popover") ? 224 : 530,
			(anchor?.x ?? w / 2) - 152,
			(anchor?.y ?? 20) + (anchor?.height ?? 0) + 6,
		)
		a.scroll = "1"
	}
	if (has("icon-picker")) {
		panel(312, 390, anchor?.x, anchor?.y)
		a.scroll = "1"
	}
	if (has("icon-grid")) {
		a.columns = "8"
		a.gap = "5"
	}
	if (has("te-page-blank") && state) {
		const left = state.sidebarVisible ? state.sidebarWidth : CONTENT_INSET
		const top = pageTopOf(state.addressBar)
		at(left, top)
		style({
			width: Math.max(1, w - left - CONTENT_INSET),
			height: Math.max(1, h - top - CONTENT_INSET),
			radius: 10,
			shadow: true,
		})
	}
	if (has("te-popover")) panel(392, 310)
	if (has("te-modes")) at(8, 8)
	if (has("te-pad-buttons")) at(Math.min(w - 130, 278), 160)
	if (has("te-handle")) {
		at((Math.min(w - 16, 392) - 20) * Number(get("data-x")) - 7, 198 * Number(get("data-y")) - 7)
		style({ width: 14, height: 14, radius: 7, shadow: true })
		a.fill = get("title") ?? "ink-accent"
	}
	if (has("te-swatch")) {
		a.fill = get("data-color") ?? "ink-field"
		if (get("aria-pressed") === "true") a.selected = "1"
	}
	if (has("te-theme")) delete a.fill
	if (has("site-action"))
		style({ ...button, expand: true, justify: "center", background: "field", height: 36 })

	if (n.parent?.has("palette-input") && n.tag === "input") a.completion = "1"
	if (has("palette-input")) a.justify = "center"
	if (has("te-theme-delete")) at(18, 0)
	if (has("te-dial")) {
		a.range = get("aria-valuenow") ?? "0"
		a.label = "Grain"
	}
	if (has("dl-bar")) {
		style({ height: 4, radius: 2, background: "line" })
		a.progress = get("data-progress") ?? "0"
		if (has("indeterminate")) a.waiting = "1"
	}
	if (has("dl-card")) {
		panel(355, 420, 12, h - 440)
		a.scroll = "1"
	}
	if (has("peek-card") && state?.peek) {
		const { x, y, width, height } = state.peek.frame
		at(x, y)
		style({ width, height, background: "palette", radius: 14, shadow: true })
	}
	if (
		has("palette-results") ||
		has("site-scroll") ||
		has("settings-content") ||
		has("settings-nav") ||
		has("dl-list") ||
		has("arc-list")
	)
		a.scroll = "1"
	if (n.tag === "input" || n.tag === "textarea") {
		const type = get("type") ?? "text"
		a.type = type
		a.placeholder = get("placeholder") ?? ""
		if (type === "checkbox") {
			a.toggle = "1"
			style({
				width: 18,
				height: 18,
				radius: 5,
				background: n.attrs.has("checked") ? "accent" : "field",
			})
		} else {
			style({
				height: n.tag === "textarea" ? 88 : 32,
				justify: "center",
				radius: 6,
				foreground: "text",
			})
			if (n.parent?.has("te-wave") || n.parent?.has("palette-input")) a.width = "100%"
			else if (n.parent?.item?.attrs.axis === "row") a.grow = "1"
			if (type === "range") {
				a.range = get("value") ?? "0"
				a.min = get("min") ?? "0"
				a.step = get("step") ?? "1"
			} else if (
				n.parent?.has("palette-input") ||
				n.parent?.has("find-bar") ||
				has("profile-name-input")
			)
				a.autofocus = "1"
			else style({ background: "field", padding: 5 })
		}
	}
}
