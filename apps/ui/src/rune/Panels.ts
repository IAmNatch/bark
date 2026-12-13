import {
	backdropOf,
	type BrowserState,
	CONTENT_INSET,
	pageTopOf,
	LITTLE_ARC_TOOLBAR_HEIGHT,
} from "@bark/protocol"
import { MENU_WIDTH, MENU_MARGIN, MENU_ROW_HEIGHT, MENU_SEPARATOR_HEIGHT } from "../menu-nav.ts"
import { addressAnchor } from "../top-bar.ts"
import { splitDragStyle } from "./SplitDrag.ts"
import { welcomeStyle } from "./Welcome.ts"
import type { Node } from "./Host.ts"
import { backdropPaint, nativeStyle, type ShellStyle } from "./Styles.ts"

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
const tool: ShellStyle = { ...button, width: 28, justify: "center", inset: undefined }
const card: ShellStyle = { background: "palette", radius: 14, shadow: true, padding: 10, gap: 6 }
const secondary: ShellStyle = { foreground: "muted", font: "small" }
// These recipes are shared by every row. Compile once, including across resizes.
const buttonAttrs = nativeStyle(button, false)
const recipes = new Map<string, ReturnType<typeof nativeStyle>>()
function group(names: string, style: ShellStyle) {
	const attrs = nativeStyle(style, false)
	for (const name of names.split(" ")) recipes.set(name, attrs)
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
	background: "line",
	layout: "row",
	padding: 3,
})
group("settings-switch-knob", { width: 15, height: 15, radius: 8, background: "palette" })
group(
	"archive-after archive-after-choices prompt-glyphs settings-nav-head settings-nav-profile settings-store-field settings-store-head settings-status mod-companion mod-command mod-site mod-surfaces boost-heading boost-chips boost-code-header",
	row,
)
group("archive-after-label feedback-status mod-copy settings-store-text boost-code-title", {
	expand: true,
})
group("feedback-heading", { font: "heading", expand: true })
group("settings-title settings-store-title", { font: "heading" })
group("feedback-box", {
	width: 17,
	height: 17,
	radius: 5,
	align: "center",
	justify: "center",
	background: "line",
})
group("feedback-label", { ...row, expand: true, gap: 0 })
group("feedback-attachments mod-settings mod-catalog boost-code", { gap: 8 })
group("archive-empty dl-empty settings-empty", {
	...secondary,
	expand: true,
	align: "center",
	justify: "center",
	gap: 6,
})
group("mod-tabs mod-section-line", { ...row, justify: "between" })
group("mod-listing", { ...row, padding: 10, gap: 10, background: "field" })
group("settings-tile settings-profile-icon", {
	width: 32,
	height: 32,
	radius: 8,
	justify: "center",
	align: "center",
	background: "key",
})
group("settings-theme", { ...row, radius: 8 })
group("settings-theme-pick", { ...button, height: 42, expand: true })
group("settings-theme-swatch", { width: 27, height: 27, radius: 14 })
group("settings-app-icon", { layout: "column", align: "center", justify: "center", gap: 2, height: 78 })
group("settings-app-icon-picture", { width: 50, height: 50 })
group("settings-app-icon-check", {
	background: "accent",
	foreground: "palette",
	width: 17,
	height: 17,
	radius: 9,
	align: "center",
	justify: "center",
})
group("settings-app-icon-name dl-kind dl-count", { font: "small" })
group("dl-row", { ...row, height: 54, gap: 2 })
group("dl-tile", { height: 172, gap: 4, padding: 6, background: "field", radius: 8 })
group("dl-peek-footer", { ...row, justify: "end" })
group("dl-thumb", { background: "key", radius: 8, align: "center", justify: "center" })
group("find-bar", { ...row, background: "palette", radius: 10, padding: 4, fullHeight: true })

const clamp = (value: number, limit: number) => Math.max(0, Math.min(value, limit))
export function panelStyle(
	n: Node,
	a: Record<string, string>,
	{ width: w, height: h }: Size,
	state: BrowserState | null,
) {
	const classes = n.style?.classes ?? []
	const has = (name: string) => classes.includes(name)
	const get = (name: string) => n.attrs.get(name)
	const style = (s: ShellStyle) => Object.assign(a, nativeStyle(s, false))
	const at = (x: number, y: number) => Object.assign(a, { absolute: "1", left: String(x), top: String(y) })
	const full = () => Object.assign(a, { width: "100%", height: "100%" })
	if (welcomeStyle(n, a, w, h, state)) return
	if (n.tag === "text") {
		if (
			n.parent?.tag === "p" ||
			n.parent?.tag === "strong" ||
			n.parent?.has("settings-row-detail") ||
			n.parent?.has("settings-store-detail") ||
			n.parent?.has("settings-row-label") ||
			n.parent?.has("feedback-status") ||
			n.parent?.has("archive-after-label")
		)
			a.wrap = "1"
		for (const prop of ["color", "size", "weight", "tracking"]) {
			const v = n.parent?.item?.attrs[prop]
			if (v) a[prop] = v
		}
		return
	}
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
	if (splitDragStyle(n, a, w, h, state)) return
	if (
		(has("little-arc-address") && w < 640) ||
		(has("little-arc-keys") && w < 550) ||
		has("backdrop") ||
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
	if (n.tag === "button" && !has("icon-button")) Object.assign(a, buttonAttrs)
	for (const name of classes) {
		const recipe = recipes.get(name)
		if (recipe) Object.assign(a, recipe)
	}
	if (has("little-arc-site") || has("dl-text") || has("settings-row-text") || has("mod-copy")) a.clip = "1"
	if (
		has("little-arc-title") ||
		has("little-arc-address") ||
		has("little-arc-toast") ||
		has("toast-text") ||
		has("palette-detail") ||
		has("settings-theme-name") ||
		n.parent?.has("feedback-label")
	)
		a.shrink = "1"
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
		a.fill = "ink-line"
	if (get("aria-checked") === "true" && has("settings-switch")) {
		a.fill = "ink-accent"
		a.justify = "end"
	}
	if (has("settings-panel-title")) a.grow = "1"
	if (has("selected") || has("primary") || has("chosen")) a.color = "ink-accent"
	if (has("settings-row") && w < 660 && !has("settings-app-icon-chosen"))
		style({ layout: "column", align: "stretch" })
	if (has("settings-nav") && w < 760) a.width = "132"
	if (n.parent?.has("settings-section") && has("settings-tile")) style({ width: 24, height: 24 })
	if (has("settings-segmented") && !has("feedback-kinds") && w < 510) {
		a.columns = "2"
		a.axis = "column"
	}
	if (has("mod-listing")) delete a.height
	if (has("mod-tabs") && w < 680) style({ layout: "column", align: "stretch" })
	if (has("settings-themes") || has("settings-app-icons")) {
		a.columns = String(
			Math.max(
				1,
				Math.floor((Math.min(w, 836) - (w < 760 ? 196 : 242)) / (has("settings-themes") ? 172 : 95)),
			),
		)
		a.gap = "6"
	}
	if (has("settings-theme-swatch") && state) {
		const theme = state.themes.find((t) => t.id === get("data-theme"))
		if (theme) Object.assign(a, backdropPaint(backdropOf(theme, state.appearance)))
	}
	if (has("settings-app-icon-hero")) style({ width: 64, height: 64 })
	if (n.tag === "img" && n.parent?.has("settings-app-icon-picture")) style({ width: 50, height: 50 })
	if (has("settings-app-icon-check")) at(33, 33)
	if (has("feedback-box") && n.parent?.has("on")) style({ background: "accent", foreground: "palette" })
	if (has("settings-group")) delete a.fill
	if (has("settings-range")) style({ ...row, width: 180 })
	if (n.tag === "option" && n.parent) {
		const selected = n.parent.attrs.get("value") === get("value")
		const open = n.parent.attrs.has("expanded")
		style({ ...button, width: 146, background: selected ? "line" : "field" })
		if (!selected && !open) a.hidden = "1"
		a.option = "1"
		a.label = n.label()
	}
	if (has("prompt-card")) style({ gap: 10, padding: 4 })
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
		} else if (has("feedback")) {
			panel(
				600,
				n.children.some((c) => c.has("feedback-attachments")) ? 330 : 264,
				(w - 600) / 2,
				h * 0.15,
			)
			style({ gap: 10, padding: 14 })
			a.scroll = "1"
		} else panel(600, 470, (w - 600) / 2, h * 0.15)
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
	if (has("site-extensions")) {
		a.columns = "5"
		a.gap = "4"
	}
	if (has("site-secure")) style({ ...row, ...secondary })
	if (has("site-pin")) {
		at(36, 0)
		style({ width: 20, height: 20, justify: "center", radius: 10, background: "palette" })
	}
	if (has("site-tile")) delete a.grow
	if (has("site-popover")) {
		const location = state ? addressAnchor(state, w) : undefined
		panel(
			344,
			has("prompt-popover") ? (overlay?._tag === "SignIn" ? 245 : 176) : 530,
			(anchor?.x ?? location?.x ?? w / 2) - 152,
			(anchor ? anchor.y + anchor.height : (location?.bottom ?? 20)) + 6,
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

	if (n.tag === "input" && get("role") === "combobox") {
		a.navigate = "1"
		const suffix = get("data-completion")
		if (suffix) a.completion = suffix
	}
	if (has("palette-input")) {
		a.justify = "center"
		a.clip = "1"
	}
	// The prefix reserves the same glyph advance as the editable input underneath.
	if (has("palette-completion")) {
		at(0, 8)
		style({ layout: "row", gap: 0 })
		a.width = "100%"
		a.inert = "1"
	}
	if (has("palette-typed")) a.opacity = "0"
	if (has("palette-rest")) {
		a.color = "ink-muted"
		a.fill = "ink-line"
		a.shrink = "1"
	}
	if (has("little-arc-toast") && w < 480) style({ gap: 3, inset: [0, 4, 0, 4] })
	if (has("palette-detail")) a.maxWidth = String(Math.min(w * 0.28, 205))
	if (has("palette-title") || has("peek-heading")) a.clip = "1"
	if (has("archive-after") && w < 555) style({ layout: "column", align: "stretch" })
	if (has("icon") && (n.parent?.has("settings-app-icon-check") || n.parent?.has("feedback-box")))
		a.color = "ink-palette"
	if (has("icon") && n.parent?.has("selected")) a.color = "ink-accent"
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
	if (has("dl-bucket") && anchor) {
		at(anchor.x, anchor.y)
		style({ width: anchor.width, height: anchor.height, justify: "center" })
	}
	if (has("dl-card")) {
		const height = Math.min(Number(get("data-height") ?? 620), Math.max(1, h - 62))
		panel(
			has("big") ? Math.min(780, w - 24) : (state?.sidebarWidth ?? 260) - 16,
			height,
			8,
			h - height - 46,
		)
		style({ padding: 8, gap: 6 })
	}
	if (has("dl-grid") || has("dl-tile")) {
		const available = Math.min(w - 24, 780) - 16
		const columns = Math.max(1, Math.floor(available / 170))
		if (has("dl-grid")) {
			a.columns = String(columns)
			style({ expand: true, gap: 6 })
			a.scroll = "1"
		} else a.width = String(Math.max(1, Math.floor((available - (columns - 1) * 6) / columns)))
	}
	if (has("dl-open")) {
		style({ expand: true, height: 50 })
		if (n.parent?.has("dl-tile")) style({ layout: "column", align: "stretch", height: 160 })
	}
	if (has("dl-round") && n.parent?.has("dl-tile")) at(8, 8)
	if (has("dl-thumb")) {
		const tile = n.parent?.parent?.has("dl-tile")
		if (tile) {
			a.width = "100%"
			a.height = "112"
		} else style({ width: 42, height: 42 })
		a.clip = "1"
	}
	if (n.tag === "img" && n.parent?.has("dl-thumb")) {
		at(0, 0)
		full()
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
				height: n.tag === "textarea" ? (n.parent?.has("mod-editor") ? 228 : 105) : 32,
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
			} else {
				const palette = n.parent?.has("palette-input")
				const plain = palette || n.parent?.has("find-bar") || has("profile-name-input")
				if (
					plain ||
					n.parent?.has("palette-field") ||
					get("autocomplete") === "username" ||
					(has("feedback-field") && n.tag === "input")
				)
					a.autofocus = "1"
				if (n.tag === "textarea") style({ background: "key", padding: 8 })
				else if (!plain) style({ background: "key", inset: [8, 7, 8, 7] })
				else style({ inset: [8, 0, 8, 0] })
			}
		}
	}
}
