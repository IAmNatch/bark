import { Option, Schema } from "effect"
import { resolveStyle, Style, type Color } from "@bark/mod-ui/style"
import {
	type Backdrop,
	type BrowserState,
	hexOfHsl,
	SPLIT_GAP,
	SIDEBAR_WIDTH,
	CONTENT_INSET,
	TOP_BAR_HEIGHT,
} from "@bark/protocol"
import { activeTab } from "../tabs.ts"
import { shownTheme, themeTokens, blendedColors, grainOpacity } from "../theme.ts"
import { isLight } from "../top-bar.ts"
import { luminanceOf } from "../contrast.ts"

type Insets = readonly [top: number, right: number, bottom: number, left: number]
export interface ShellStyle extends Style {
	inset?: Insets
	margin?: Insets
	align?: "stretch" | "center"
	justify?: "center" | "end" | "between"
	hover?: Color
	press?: Color
	shadow?: boolean
	reveal?: boolean
	windowDrag?: boolean
	fullHeight?: boolean
}
const tool: ShellStyle = {
	layout: "row",
	width: 28,
	height: 28,
	justify: "center",
	radius: 7,
	foreground: "muted",
	hover: "hover",
	press: "pressed",
}
const line: ShellStyle = { layout: "row", height: 36, gap: 10, inset: [0, 10, 0, 10], radius: 9 }
const action: ShellStyle = { ...line, foreground: "muted", hover: "hover", press: "pressed" }
const select: ShellStyle = { ...line, expand: true, inset: [0, 4, 0, 10] }
const strip: ShellStyle = { layout: "row", gap: 2 }

const recipes = new Map<string, ShellStyle>(
	Object.entries({
		"sidebar-mod": { padding: 5, gap: 4, radius: 10, background: "key", margin: [2, 0, 6, 0] },
		"mod-header": { layout: "row", height: 20, gap: 6, foreground: "muted", font: "label" },
		"mod-row": { ...action, height: 28 },
		"mod-provider": action,
		"mod-strip": { ...strip, gap: 4 },
		"mod-compact": { layout: "row", height: 28, background: "key", radius: 7 },
		"mod-expand": { ...tool, width: 20 },
		"mod-command-space": { expand: true },
		"mod-command-header": { layout: "row", height: 44, gap: 8 },
		"mod-command-owner": { foreground: "muted" },
		"mod-titlebar": { layout: "row", height: 44, justify: "center", windowDrag: true },
		"new-tab-mods": { gap: 6, padding: 6 },
		overlay: { foreground: "text" },
		"little-arc": { foreground: "text" },
		"mod-window": { foreground: "text" },
		app: { layout: "row", align: "stretch", foreground: "text" },
		sidebar: { inset: [0, 8, 6, 8] },
		titlebar: { ...strip, height: 44, inset: [6, 0, 0, 0], windowDrag: true },
		"traffic-lights": { width: 70 },
		"window-buttons": { layout: "row", height: 14, gap: 6, inset: [0, 0, 0, 10] },
		"window-button": { width: 14, height: 14, radius: 7 },
		spacer: { expand: true },
		"icon-button": tool,
		"address-button": tool,
		"extension-action": tool,
		"top-bar": {
			...strip,
			foreground: "text",
			height: TOP_BAR_HEIGHT + 10,
			windowDrag: true,
			radius: 10,
		},
		"top-bar-end": strip,
		extensions: strip,
		"address-actions": strip,
		"address-site": { layout: "row", expand: true, fullHeight: true, inset: [0, 8, 0, 8] },
		"address-placeholder": { foreground: "muted" },
		"address-title": { foreground: "muted" },
		"address-path": { foreground: "muted" },
		"address-not-secure": { layout: "row", gap: 3, font: "small", foreground: "accent" },
		"profile-viewport": { expand: true, margin: [0, -8, 0, -8] },
		"profile-track": { expand: true },
		"profile-pane": { expand: true, inset: [6, 8, 0, 8] },
		"profile-header": {
			...action,
			height: 32,
			inset: [0, 8, 0, 8],
			margin: [2, 0, 4, 0],
			gap: 9,
			radius: "md",
			font: "heading",
		},
		"profile-glyph": { foreground: "accent" },
		"favorites-zone": { margin: [0, 0, 10, 0] },
		favorites: { gap: "md" },
		"favorite-select": {
			height: 48,
			radius: "lg",
			justify: "center",
			align: "center",
			background: "field",
			shadow: true,
			hover: "hover",
		},
		"tab-scroll": { expand: true, inset: [0, 8, 8, 8], margin: [0, -8, 0, -8] },
		tabs: { gap: 2 },
		tab: { layout: "row", height: 36, radius: 9, hover: "hover" },
		"favorite-rename": select,
		"media-stack": { gap: 4, margin: [4, 0, 4, 0] },
		"media-player": { inset: [6, 8, 6, 8], radius: 12, background: "field", shadow: true },
		"media-button": tool,
		"media-close": { ...tool, width: 20, height: 20, reveal: true },
		"media-open": { layout: "row", gap: 8, height: 36 },
		"media-artwork": {
			width: 30,
			height: 30,
			radius: 7,
			background: "card",
			align: "center",
			justify: "center",
		},
		"media-text": { expand: true },
		"media-title": { font: "label" },
		"media-byline": { font: "small", foreground: "muted" },
		"media-controls": { ...strip, justify: "center" },
		"tab-name-input": { expand: true, height: 26 },
		"pinned-folder-input": { expand: true, height: 26 },
		"split-parts": { layout: "row", expand: true, fullHeight: true },
		"split-part": { layout: "row", expand: true, fullHeight: true, radius: 8, hover: "hover" },
		"tab-group-header": { layout: "row", height: 32, radius: 8, hover: "hover" },
		"tab-group-toggle": { ...select, height: 32, font: "heading" },
		"tab-group-dot": { width: 9, height: 9, radius: 5, background: "accent" },
		"tab-group-count": { foreground: "muted", font: "small" },
		"tab-group-tabs": { inset: [0, 0, 0, 10] },
		"tab-select": select,
		"tab-rename": select,
		"tab-close": { ...tool, width: 24, height: 24, radius: "sm", margin: [0, 6, 0, 0], reveal: true },
		"tab-sound": { ...tool, width: 22, height: 22, radius: 5 },
		"pinned-folder-header": { layout: "row", height: 36, radius: 9, hover: "hover" },
		"pinned-folder-toggle": select,
		"live-folder-toggle": select,
		"pinned-folder-children": { inset: [0, 0, 0, 18] },
		"pinned-folder-empty-row": { height: 28 },
		divider: { layout: "row", height: 21, margin: [2, 10, 2, 10] },
		clear: {
			layout: "row",
			gap: 3,
			inset: [2, 6, 2, 6],
			radius: 5,
			foreground: "muted",
			font: "small",
			hover: "pressed",
			reveal: true,
		},
		"new-tab": { ...action, margin: [0, 0, 2, 0] },
		"bottom-bar": { layout: "row", height: 40, gap: "xs", inset: [0, 2, 0, 2] },
		"bottom-start": { layout: "row" },
		bucket: tool,
		"feedback-button": tool,
		spaces: { ...strip, expand: true, margin: [0, 28, 0, 0] },
		space: tool,
		content: { expand: true },
		"split-panes": { layout: "row", expand: true, align: "stretch" },
		"split-pane": { expand: true, radius: 10 },
		"split-divider": { width: SPLIT_GAP, hover: "hover" },
		"agent-bar": action,
		"update-bar": action,
		"agent-stop": tool,
		"empty-page": {
			expand: true,
			justify: "center",
			align: "center",
			padding: 24,
			radius: 10,
			foreground: "text",
		},
		"empty-start": { align: "center", margin: [0, 0, 36, 0] },
		"empty-title": { foreground: "muted", margin: [14, 0, 22, 0] },
		"empty-search": {
			...action,
			height: 44,
			radius: 11,
			inset: [0, 10, 0, 14],
			background: "key",
			hover: "pressed",
		},
		"empty-reopen": { ...action, radius: 11, inset: [0, 10, 0, 14], margin: [6, 0, 0, 0] },
		"empty-search-label": { expand: true },
		"empty-reopen-label": { expand: true },
		"empty-search-keys": { layout: "row", gap: 3 },
		"page-waking": { expand: true, radius: 10 },
		"page-waking-line": { height: 3, background: "line" },
		"page-problem": {
			expand: true,
			padding: 16,
			radius: 10,
			justify: "center",
			align: "center",
			gap: "md",
			background: "palette",
		},
		"page-problem-title": { font: "heading" },
		"page-problem-detail": { foreground: "muted" },
		"page-problem-code": { font: "small", foreground: "muted" },
		"page-problem-button": {
			...action,
			margin: [8, 0, 0, 0],
			foreground: "text",
			background: "key",
			hover: "pressed",
		},
	} satisfies Record<string, ShellStyle>),
)
type Paint = Record<Color, string>
type Attributes = Record<string, string>
const transparent = (color: string, alpha: number) =>
	color +
	Math.round(alpha * 255)
		.toString(16)
		.padStart(2, "0")
const palette = (tokens: ReturnType<typeof themeTokens>): Paint => {
	const { light } = tokens
	const text = hexOfHsl(tokens.text)
	return {
		text,
		muted: transparent(text, light ? 0.8 : 0.9),
		accent: hexOfHsl(tokens.accent),
		palette: hexOfHsl(tokens.palette),
		line: transparent(text, 0.12),
		field: transparent("#ffffff", light ? 0.46 : 0.1),
		card: transparent("#ffffff", light ? 0.84 : 0.11),
		key: transparent(text, 0.08),
		hover: transparent("#ffffff", light ? 0.38 : 0.06),
		pressed: transparent("#ffffff", light ? 0.54 : 0.09),
	}
}

// Keep the public mod vocabulary portable. Translate the shell's extra interaction and edge
// geometry alongside it, using the same units, fonts and symbolic colors as styled() in mods.
export const nativeStyle = (style: ShellStyle, bar: boolean): Attributes => {
	const {
		inset,
		margin,
		align,
		justify,
		hover,
		press,
		shadow,
		reveal,
		windowDrag,
		fullHeight,
		...portable
	} = style
	const { font, foreground, background, layout, gap, padding, radius, width, height, expand } =
		resolveStyle(portable)
	const out: Attributes = {}
	const role = (name: Color) => (bar ? "bar-" : "ink-") + name
	const set = (name: string, value: string | number | undefined) => {
		if (value !== undefined) out[name] = String(value)
	}
	set("axis", layout)
	set("align", align ?? (layout === "row" ? "center" : undefined))
	set("justify", justify)
	set("size", font?.size)
	set("weight", font?.weight)
	set("tracking", font?.tracking)
	set("fill", background && role(background))
	set("color", foreground && role(foreground))
	set("hover", hover && role(hover))
	set("press", press && role(press))
	set("width", width)
	set("height", fullHeight ? "100%" : height)
	set("gap", gap)
	set("radius", radius)
	if (expand) out.grow = "1"
	if (windowDrag) out.drag = "drag"
	if (reveal) out.reveal = "1"
	if (shadow) out.shadow = "1"
	for (const [i, side] of ["top", "right", "bottom", "left"].entries()) {
		const pad = inset?.[i] ?? padding
		if (pad) set("padding-" + side, pad)
		if (margin?.[i]) set("margin-" + side, margin[i])
	}
	return out
}

interface Element {
	readonly tag: string
	readonly attrs: ReadonlyMap<string, string>
}
interface Computed {
	attrs: Attributes
	classes: string[]
	bar: boolean
}
// Resize patches only touch the width-dependent boxes. Descent through tab rows would make
// every pointer move proportional to the number of open tabs.
export const sidebarGeometry = (classes: readonly string[], attrs: Attributes, width = SIDEBAR_WIDTH) => {
	if (classes.includes("sidebar")) attrs.width = String(width)
	else if (classes.includes("top-bar")) attrs.left ??= String(width)
	else if (classes.includes("sidebar-edge")) attrs.left = String(width - 6)
	else if (classes.includes("spaces")) attrs.room = String(Math.max(0, width - 140))
	else if (classes.includes("favorites")) attrs.columns = String(Math.max(1, Math.floor((width - 8) / 60)))
	else return false
	return true
}
export const styleEnvironment = (browser: BrowserState | null) => {
	const hidden = browser?.sidebarVisible === false
	return {
		hidden,
		top: browser?.addressBar === "TopBar",
		lights: hidden && browser?.windowButtons === "System",
	}
}
export const paintEnvironment = (browser: BrowserState | null) => ({
	backdrop: shownTheme(browser).backdrop,
	page: browser?.addressBar === "TopBar" ? activeTab(browser)?.color : null,
})

// A picker preview needs only the gradient. Building text and toolbar roles
// for every swatch also runs the accent contrast search for each of them.
export const backdropPaint = (backdrop: Backdrop, colors = blendedColors(backdrop)) => {
	const attrs: Attributes = {}
	attrs.scheme = backdrop.scheme === "Light" ? "light" : "dark"
	if (colors[0]) {
		attrs.fill = colors[0]
		attrs.end = colors.at(-1) ?? colors[0]
	}
	if (colors.length === 3 && colors[1]) attrs.middle = colors[1]
	return attrs
}

// One table on the root. Dragging a theme handle must never rewrite all the rows.
export const themePaint = ({ backdrop, page }: ReturnType<typeof paintEnvironment>) => {
	const tokens = themeTokens(backdrop)
	const ink = palette(tokens)
	const bar = { ...ink }
	if (page) {
		const light = isLight(page)
		const extreme = light ? luminanceOf(page) > 0.62 : luminanceOf(page) < 0.045
		const solid = light ? "#000000" : "#ffffff"
		const wash = extreme ? solid : light ? "#ffffff" : "#000000"
		bar.text = extreme ? transparent(solid, 0.88) : solid
		bar.muted = extreme ? transparent(solid, 0.8) : solid
		bar.hover = transparent(wash, 0.08)
		bar.pressed = transparent(wash, 0.14)
		bar.accent = bar.text
	}
	const attrs = backdropPaint(backdrop, tokens.colors)
	for (const [role, value] of Object.entries(ink)) attrs["ink-" + role] = value
	for (const [role, value] of Object.entries(bar)) attrs["bar-" + role] = value
	attrs.surface = page ?? (tokens.light ? "#ffffff" : "#1c1c1e")
	attrs.focus = ink.accent
	attrs.grain = String(grainOpacity(backdrop.grain))
	return attrs
}

const decodeStyle = Schema.decodeUnknownOption(Schema.fromJsonString(Style))
export const compileStyles = ({ hidden, top, lights }: ReturnType<typeof styleEnvironment>) => {
	const root: Computed = { attrs: {}, classes: [], bar: false }
	const cache = new WeakMap<Computed, Map<string, Computed>>()
	return (el: Element, parent: Computed = root): Computed => {
		const raw = el.attrs.get("class") ?? ""
		const names = raw.startsWith("app ") ? "app" : raw
		const disabled = el.attrs.has("disabled")
		const inline = el.attrs.get("bark-style")
		const key = [el.tag, names, disabled, el.attrs.has("inert"), inline].join("|")
		const siblings = cache.get(parent) ?? new Map<string, Computed>()
		const existing = siblings.get(key)
		if (existing) return existing
		const classes = names.split(" ")
		const has = (c: string) => classes.includes(c)
		const inside = (c: string) => parent.classes.includes(c)
		const bar = has("top-bar") || has("empty-page") || parent.bar
		const recipe: { -readonly [K in keyof ShellStyle]: ShellStyle[K] } = {}
		for (const name of classes) Object.assign(recipe, recipes.get(name))
		if (has("address"))
			Object.assign(
				recipe,
				top
					? {
							...strip,
							expand: true,
							height: 28,
							margin: [0, 0, 0, 6],
							inset: [0, 3, 0, 0],
							radius: 8,
							hover: "hover",
						}
					: {
							...strip,
							height: 38,
							margin: [0, 0, 4, 0],
							inset: [0, 5, 0, 0],
							radius: 11,
							background: "field",
							shadow: true,
							hover: "pressed",
						},
			)
		if (has("content"))
			recipe.inset = [
				CONTENT_INSET + (top ? TOP_BAR_HEIGHT : 0),
				CONTENT_INSET,
				CONTENT_INSET,
				hidden ? CONTENT_INSET : 0,
			]
		if (has("address-site") && !top) recipe.inset = [0, 4, 0, 12]
		if (has("address-actions") && top && !has("open")) recipe.reveal = true
		if (
			(has("active") && has("tab")) ||
			(has("editing") && has("address")) ||
			(has("favorite-select") && inside("active"))
		) {
			recipe.background = "card"
			recipe.shadow = true
			delete recipe.hover
		}
		if (has("copied") || (has("active") && (has("space") || has("address-button"))))
			recipe.foreground = "accent"
		if (has("profile-glyph") && inside("space")) delete recipe.foreground
		if (el.tag === "button" && (has("open") || has("opening"))) recipe.background = "hover"
		if (has("empty") && (has("favorites-zone") || has("pinned-zone"))) {
			recipe.height = has("favorites-zone") ? 48 : 36
			recipe.radius = has("favorites-zone") ? 12 : 9
			recipe.align = recipe.justify = "center"
			recipe.foreground = "muted"
			recipe.background = "key"
			recipe.font = "small"
		}
		if (has("top-bar")) recipe.inset = [0, 4, 10, lights ? 68 : 4]
		if (has("split-part") && has("focused")) recipe.background = "field"
		if (has("favicon")) {
			recipe.width = recipe.height = inside("favorite-select") ? 20 : 16
			recipe.radius = 4
			recipe.align = "center"
			recipe.justify = "center"
			if (has("placeholder") || el.tag === "img") {
				recipe.background = "accent"
				recipe.foreground = "palette"
			}
		}
		if (has("agent-orb"))
			Object.assign(recipe, { width: 16, height: 16, radius: 8, background: "accent" })
		if (el.tag === "kbd" && inside("empty-search-keys"))
			Object.assign(recipe, {
				height: 20,
				inset: [0, 5, 0, 5],
				radius: 5,
				background: "key",
				font: "small",
				justify: "center",
				align: "center",
			})
		if (inline) {
			const style = decodeStyle(inline)
			if (Option.isSome(style)) Object.assign(recipe, style.value)
		}
		const attrs = nativeStyle(recipe, bar)
		if (has("window-button"))
			attrs.fill = has("close") ? "#ff5f57" : has("zoom") ? "#28c840" : "ink-muted"
		if (has("profile-viewport") || has("page-waking")) attrs.clip = "1"
		if (has("favorites-zone") && !has("empty")) {
			attrs.scroll = "1"
			attrs.maxHeight = "164"
		}
		if (has("empty-page")) attrs.fill = "surface"
		if (has("empty-start")) {
			attrs.width = "100%"
			attrs.maxWidth = "420"
		}
		if (has("empty-search") || has("empty-reopen")) attrs.width = "100%"
		if (has("empty-title")) {
			attrs.size = "15"
			attrs.weight = "500"
		}
		if (
			el.tag === "text" &&
			(inside("page-problem-title") || inside("page-problem-detail") || inside("page-problem-code"))
		) {
			attrs.wrap = attrs.centerText = "1"
			attrs.maxWidth = "400"
		}
		if (has("page-waking-snapshot") || has("page-waking-line")) {
			attrs.absolute = "1"
			attrs.width = "100%"
			if (has("page-waking-snapshot")) attrs.height = "100%"
			else attrs.progress = attrs.waiting = "1"
		}
		if (has("agent-orb")) attrs.pulse = "1"
		for (const k of ["color", "size", "weight", "tracking"])
			if (!attrs[k] && parent.attrs[k]) attrs[k] = parent.attrs[k]
		if (has("top-bar")) {
			attrs.fill = "surface"
			if (hidden) attrs.left = String(CONTENT_INSET)
			attrs.top = attrs.right = String(CONTENT_INSET)
		}

		if (has("sidebar-edge")) {
			attrs.top = "0"
			attrs.height = "100%"
			attrs.width = "6"
		}
		if (has("profile-header")) {
			attrs.size = "14"
			attrs.weight = "650"
		}
		if (has("favicon") && (has("placeholder") || el.tag === "img")) {
			attrs.size = "10"
			attrs.weight = "700"
		}
		if (
			has("icon-check") &&
			(inside("copied") || inside("done") || inside("little-arc-toast") || inside("icon-button"))
		)
			attrs.confirm = "1"
		if (has("icon-reload") && inside("turned")) attrs.reload = "1"
		if (has("live-folder-spinner") || has("settings-spinner")) attrs.spinner = "1"
		if (has("loading")) attrs.loading = "1"
		if (has("icon") || has("close-morph") || has("mark")) {
			const glyph = classes.find((c) => c.startsWith("icon-") || c.startsWith("glyph-") || c === "mark")
			if (glyph) attrs.glyph = glyph === "glyph-private" ? "icon-private" : glyph
			if (inside("new-tab")) attrs.glyph = "new-tab-icon-plus"
			if (has("close-morph")) attrs.glyph = inside("removes") ? "icon-minus" : "icon-close"
			attrs.width = attrs.height = inside("clear") ? "12" : has("close-morph") ? "14" : "16"
		}
		if (has("profile-glyph") && inside("space")) {
			attrs.width = attrs.height = inside("active") ? "17" : "15"
		}
		if (has("profile-emoji") && inside("space")) {
			attrs.size = inside("active") ? "16" : "14"
			if (!inside("active")) attrs.opacity = "0.6"
		}
		if (has("mark") && inside("empty-start")) {
			attrs.width = attrs.height = "44"
			attrs.color = "ink-accent"
		}
		if (el.tag === "hr") {
			attrs.height = "1"
			attrs.fill = "ink-line"
			attrs.grow = "1"
		}

		if (disabled) {
			attrs.opacity = "0.35"
			delete attrs.hover
			delete attrs.press
		}
		if (
			has("backdrops") ||
			has("address-shine") ||
			(has("profile-pane") && !has("active")) ||
			el.attrs.has("inert") ||
			(hidden && (has("sidebar") || has("sidebar-edge")))
		)
			attrs.hidden = "1"
		const result = { attrs, classes, bar }
		siblings.set(key, result)
		cache.set(parent, siblings)
		return result
	}
}
