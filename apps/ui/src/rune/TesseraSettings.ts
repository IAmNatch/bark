/**
 * Rune styles for Tessera Settings screens and controls (`ts:scroll`, `ts:section`, `ts:frame`,
 * `ts:property`, `ts:toggle` switch, `ts:select`, `ts:slider`, `ts:button`, `ts:badge`, `ts:grid`,
 * `bark.mark`, `bark.tile`, `bark.profileMark`, `bark.themeSwatch`, `bark.windowPreview`).
 * Called from `TesseraStyles.ts` for nodes inside Settings (or a Settings sheet).
 */
import { backdropOf, type BrowserState } from "@bark/protocol"
import { grainOpacity, shownTheme } from "../theme.ts"
import type { Node } from "./Host.ts"
import { backdropPaint, nativeStyle, type ShellStyle } from "./Styles.ts"
import { numberRow } from "./Wire.ts"

type Size = { width: number; height: number }
type Attributes = Record<string, string>

export const SIDES = ["top", "right", "bottom", "left"] as const
export const BOX = [
	"axis",
	"align",
	"justify",
	"gap",
	"width",
	"height",
	"radius",
	"fill",
	"hover",
	"press",
	"grow",
]

const between = (low: number, value: number, high: number) => Math.max(low, Math.min(value, high))

/**
 * The Settings sheet's box in a window of `w` by `h`, and the measures its media queries give:
 * the gutter, header height, navigation width (icons alone in a narrow window), and content width.
 */
export const settingsFrame = (w: number, h: number) => {
	const width = Math.max(1, w <= 800 ? w - 24 : Math.min(884, w - 40))
	const height = Math.max(1, h <= 540 ? h - 24 : Math.min(660, h - 48))
	const gutter = w <= 800 ? 18 : between(20, w * 0.03, 32)
	const compact = w <= 700
	const nav = compact ? 68 : between(160, w * 0.23, 204)
	return {
		width,
		height,
		gutter,
		header: h <= 540 ? 56 : 72,
		compact,
		nav,
		content: width - nav - 2 * gutter,
	}
}

const ROW_HEIGHT = 40
const ROW_GAP = 2

const tag = (n: Node | undefined) => n?.attrs.get("data-ts")
const part = (n: Node | undefined) => n?.attrs.get("data-ts-part")
const option = (n: Node | undefined, name: string) => n?.attrs.get(`data-${name}`)
const partOf = (n: Node | undefined, name: string, owner: string) =>
	n !== undefined && part(n) === name && tag(n.parent) === owner

const SURFACE = "ink-palette+#ffffff@0.4|ink-palette+#ffffff@0.95"
const DIVIDER = "ink-text@0.09"
export const CARD = { fill: SURFACE, border: DIVIDER, shadows: "0 1 2 0 #00000008" } satisfies Attributes
const CONTROL = "ink-palette+#ffffff@0.2|#ffffff1a"
const CONTROL_SHADOW = "0 0 0 1 ink-line;0 1 3 0 #00000014"
const CONTROL_HOVER = { hoverFill: "ink-key" } satisfies Attributes
const FOCUS = numberRow("focusRing", [2, 2], "ink-muted")
const FIELD_FOCUS = numberRow("focusRing", [2, 0])
const SELECT_FACE = [12, 20, 6] as const

const TILES = new Map<string, readonly [string, string]>([
	["graphite", ["#9a9aa2", "#5c5c66"]],
	["gray", ["#9a9aa2", "#5c5c66"]],
	["pink", ["#ff7ab6", "#b65cf0"]],
	["orange", ["#ffbb3d", "#ff6a2b"]],
	["green", ["#4fe07a", "#17a34a"]],
	["indigo", ["#8b7bff", "#3b5bfd"]],
	["purple", ["#8b7bff", "#3b5bfd"]],
	["cedar", ["#f2a541", "#c2542d"]],
	["yellow", ["#f2a541", "#c2542d"]],
	["blue", ["#5ac8ff", "#1a73e8"]],
	["red", ["#ff7a6b", "#d92d20"]],
	["cyan", ["#6ee7f0", "#0ea5b7"]],
	["teal", ["#6ee7f0", "#0ea5b7"]],
])

const themeColumns = (content: number) => Math.max(1, Math.floor((content + 14) / (96 + 14)))
const columnsOf = (width: number, least: number) => Math.max(1, Math.floor((width + 8) / (least + 8)))
const SELECTION_RING = (gap: string) => `0 0 0 2 ${gap};0 0 0 4 ink-text`

const look = (style: ShellStyle, extra: Attributes = {}): Attributes => ({
	...nativeStyle(style, false),
	...extra,
})

const S = {
	page: look({ expand: true }, { scroll: "1", scrollMargin: "8", scrollBar: "1" }),
	groupTitle: look({ margin: [0, 0, 9, 0], size: 14, weight: 650, tracking: -0.21 }),
	card: look({ radius: 15, padding: 1 }, CARD),
	row: look({ layout: "row", gap: 16, margin: [0, 16, 0, 16], inset: [12, 0, 12, 0] }, { minHeight: "52" }),
	rowText: look({ gap: 3, expand: true }),
	rowLabel: look({ size: 13.5, weight: 500, tracking: -0.135 }),
	rowDetail: look({ foreground: "muted", size: 12.5, weight: 400, leading: 1.4 }),
	rowControl: look({ layout: "row", gap: 10 }),
	intro: look({ margin: [0, 0, 16, 0], foreground: "muted", size: 13, weight: 400, leading: 1.5 }),
	button: look(
		{
			layout: "row",
			justify: "center",
			height: 30,
			inset: [0, 12, 0, 12],
			radius: 9,
			foreground: "text",
			size: 12.5,
		},
		{ fill: CONTROL, shadows: CONTROL_SHADOW, ...CONTROL_HOVER, pressScale: "0.96", focusRing: FOCUS },
	),
	iconButton: look(
		{
			layout: "row",
			justify: "center",
			width: 30,
			height: 30,
			radius: 9,
			foreground: "muted",
			hover: "line",
		},
		{ pressScale: "0.96", focusRing: FOCUS, anchor: "1" },
	),
	switchTrack: look(
		{ layout: "row", width: 36, height: 21, radius: 10.5, padding: 2 },
		{ fill: "#00000029|#ffffff2e", focusRing: FOCUS },
	),
	switchKnob: look(
		{ width: 17, height: 17, radius: 8.5 },
		{ fill: "#ffffff", shadows: "0 1 2 0 #00000040" },
	),
	slider: look({ layout: "row", gap: 8 }),
	sliderValue: look(
		{ layout: "row", justify: "end", foreground: "muted", size: 12.5, numeric: "tabular" },
		{ minWidth: "40.5" },
	),
	badge: look({ layout: "row", gap: 5, foreground: "muted", size: 12 }),
	aboutMark: look(
		{ width: 48, height: 48, radius: 12, align: "center", justify: "center" },
		{ fill: "cedar", color: "#ffffff" },
	),
	navMark: look(
		{ width: 34, height: 34, radius: 10, align: "center", justify: "center" },
		{
			linear: "145 amber 0 cedar 0.7",
			shadows: "0 1 0 0 #ffffff59 inset;0 2 6 0 cedar-deep@0.3",
		},
	),
	tile: look(
		{ width: 28, height: 28, radius: 8, align: "center", justify: "center" },
		{
			color: "#ffffff",
			shadows: "0 1 0 0 #ffffff4d inset;0 -1 0 0 #0000001f inset;0 1 2 0 #0000002e",
		},
	),
	profileIcon: look({
		width: 32,
		height: 32,
		radius: 9,
		align: "center",
		justify: "center",
		background: "card",
		shadow: "card",
		size: 16,
	}),
	storeField: look(
		{
			layout: "row",
			gap: 8,
			margin: [14, 0, 0, 0],
			inset: [4, 4, 4, 12],
			radius: 11,
			foreground: "muted",
		},
		{ fill: "ink-key", focusRing: FIELD_FOCUS },
	),
	note: look({ margin: [8, 2, 0, 2], foreground: "muted", size: 12 }),
	empty: look(
		{ inset: [21, 17, 21, 17], radius: 14, align: "center", foreground: "muted", size: 13 },
		{ dash: "1 ink-text@0.2 4 3" },
	),
	track: look({ layout: "row", gap: 2, padding: 3, radius: 10, background: "key" }),
	segment: look(
		{
			layout: "row",
			justify: "center",
			gap: 5,
			height: 26,
			inset: [0, 10, 0, 10],
			radius: 7,
			foreground: "muted",
			size: 12,
		},
		{ hoverGroup: "1", focusRing: FOCUS },
	),
	segmentOn: look({ background: "card", shadow: "card", foreground: "text" }),
	appIcons: look({ inset: [11, 8, 10, 8] }, { ruleTop: "ink-line", gap: "2" }),
	appIcon: look({
		layout: "column",
		align: "center",
		gap: 5,
		inset: [8, 2, 6, 2],
		radius: 10,
		foreground: "muted",
		hover: "hover",
	}),
	appIconPicture: look({ width: 52, height: 52 }),
	appIconCheck: look(
		{
			background: "text",
			foreground: "palette",
			width: 18,
			height: 18,
			radius: 9,
			align: "center",
			justify: "center",
		},
		{ absolute: "1", left: "35", top: "35", shadows: "0 0 0 2 ink-palette", order: "1" },
	),
	appIconName: look({ size: 11.5, margin: [0, -8, 0, -8] }),
	appIconHero: look({ width: 64, height: 64, margin: [-4, 0, -4, 0] }),
	themeDelete: look(
		{ width: 20, height: 20, radius: 10, align: "center", justify: "center" },
		{ pin: numberRow("pin", [null, 4, 4, null]), fill: "#00000094", color: "#ffffff", reveal: "1" },
	),
	kbd: look(
		{
			layout: "row",
			justify: "center",
			height: 22,
			inset: [0, 5, 0, 5],
			radius: 6,
			size: 12,
			weight: 500,
			numeric: "tabular",
		},
		{
			minWidth: "22",
			fill: "ink-text@0.04",
			color: "ink-muted",
			ring: "ink-line",
			ringWidth: "1",
			lip: "ink-line",
		},
	),
	measure: look({ foreground: "muted", size: 12.5, numeric: "tabular" }),
	windowPreview: look({ height: 54, radius: 9 }),
	windowPage: look(
		{ radius: 4 },
		{ fill: "surface", shadows: `0 1 3 0 #0000001f;0 0 0 1 ${DIVIDER} inset` },
	),
	windowTabs: look(
		{ width: 16, height: 3, radius: 1.5 },
		{
			fill: "ink-muted",
			opacity: "0.55",
			shadows: "0 7 0 0 ink-muted;0 14 0 0 ink-muted;0 21 0 0 ink-muted",
		},
	),
	windowAddress: look({ height: 5, radius: 2.5 }, { fill: "ink-text", opacity: "0.76" }),
}

/** Whether `n` sits inside a Settings sheet (`ts:sheet[data-fill]`) or a standalone Settings page (`ts:scroll[data-inset=page]`). */
export const inSettingsPage = (n: Node): boolean => {
	for (let up: Node | undefined = n; up !== undefined; up = up.parent)
		if (
			(tag(up) === "sheet" && option(up, "fill") !== undefined) ||
			(tag(up) === "scroll" && option(up, "inset") === "page")
		)
			return true
	return false
}

const choicesOf = (select: Node) => {
	const options = select.children.filter((child) => child.tag === "option")
	const value = select.attrs.get("value")
	return { options, chosen: options.find((each) => each.attrs.get("value") === value) ?? options[0] }
}

const resetControl = (n: Node, a: Attributes) => {
	if (n.tag === "button" || n.tag === "select" || n.tag === "input") {
		for (const key of BOX) delete a[key]
		for (const side of SIDES) delete a["padding-" + side]
	}
}

/** Styles text nodes inside a Tessera Settings page. */
export function tesseraSettingsText(n: Node, a: Attributes): boolean {
	if (!inSettingsPage(n)) return false
	if (
		(part(n.parent) === "description" &&
			part(n.parent?.parent) === "text" &&
			tag(n.parent?.parent?.parent) === "property") ||
		(tag(n.parent) === "text" &&
			(tag(n.parent?.parent) === "scroll" || partOf(n.parent?.parent, "content", "section")))
	) {
		a.wrap = "1"
		a.pretty = "wrap"
	} else if (
		(part(n.parent) === "label" &&
			part(n.parent?.parent) === "text" &&
			tag(n.parent?.parent?.parent) === "property") ||
		tag(n.parent) === "banner" ||
		partOf(n.parent, "description", "banner") ||
		tag(n.parent) === "emptyState" ||
		partOf(n.parent, "title", "emptyState") ||
		partOf(n.parent, "description", "emptyState")
	) {
		a.wrap = "1"
	}
	if (
		tag(n.parent) === "emptyState" ||
		partOf(n.parent, "title", "emptyState") ||
		partOf(n.parent, "description", "emptyState")
	)
		a.centerText = "1"
	if (part(n.parent) === "choice" && option(n.parent, "selected") === undefined) a.hoverColor = "ink-text"
	return true
}

const themed = (backdrop: Parameters<typeof backdropPaint>[0], strength = 1): Attributes => ({
	...backdropPaint(backdrop),
	flat: "1",
	backdrop: String(strength),
})

/** Styles Tessera nodes inside the Settings sheet (`ts:sheet[width=wide]`) and Settings pages (`ts:scroll[inset=page]`). */
export function tesseraSettingsStyle(
	n: Node,
	a: Attributes,
	{ width: w, height: h }: Size,
	state: BrowserState | null,
) {
	if (!inSettingsPage(n)) return false
	const t = tag(n)
	const p = part(n)
	const frame = settingsFrame(w, h)

	// Settings outer sheet backdrop & wide panel
	if (partOf(n, "backdrop", "sheet")) {
		Object.assign(a, {
			absolute: "1",
			left: "0",
			top: "0",
			width: "100%",
			height: "100%",
			fill: "scrim",
			surfaceMotion: "scrim",
		})
		return true
	}
	if (partOf(n, "panel", "sheet")) {
		for (const side of SIDES) delete a["padding-" + side]
		Object.assign(
			a,
			look(
				{
					layout: "row",
					align: "stretch",
					width: frame.width,
					height: frame.height,
					radius: 22,
					background: "palette",
					shadow: "palette",
				},
				{
					panel: "1",
					clip: "1",
					gap: "0",
					absolute: "1",
					left: String((w - frame.width) / 2),
					top: String((h - frame.height) / 2),
					surfaceMotion: "sheet",
				},
			),
		)
		return true
	}

	// Root horizontal split inside Settings panel (`Nav` + `Panel`)
	if (t === "stack" && part(n.parent) === "panel" && tag(n.parent?.parent) === "sheet") {
		Object.assign(a, { axis: "row", align: "stretch", gap: "0", width: "100%", height: "100%" })
		return true
	}

	// Settings left navigation scroll column (`ts:scroll[inset=none]`)
	if (t === "scroll" && option(n, "inset") !== "page") {
		Object.assign(a, look({ width: frame.nav, inset: [0, 13, 12, 12] }, { scroll: "1", scrollBar: "1" }))
		if (state) {
			const { backdrop } = shownTheme(state)
			Object.assign(a, themed(backdrop, 0.4), {
				grain: String(grainOpacity(backdrop.grain)),
				grainTile: "120",
			})
		}
		return true
	}

	// Settings navigation header (`BarkMark` + `Settings` heading)
	if (t === "stack" && tag(n.parent) === "scroll" && option(n.parent, "inset") !== "page") {
		Object.assign(
			a,
			look(
				{ layout: "row", gap: 9, inset: frame.compact ? [0, 0, 0, 0] : [0, 8, 0, 8] },
				{ height: String(frame.header), align: "center" },
			),
		)
		if (frame.compact) a.justify = "center"
		return true
	}
	if (
		t === "heading" &&
		tag(n.parent?.parent) === "scroll" &&
		option(n.parent?.parent, "inset") !== "page"
	) {
		if (frame.compact) a.hidden = "1"
		else Object.assign(a, look({ size: 16, weight: 640, tracking: -0.4 }))
		return true
	}

	// Settings navigation vertical tabBar (`ts:tabBar`)
	if (t === "tabBar") {
		Object.assign(a, look({ gap: ROW_GAP, inset: [0, 0, 12, 0] }))
		return true
	}
	if (partOf(n, "indicator", "tabBar")) {
		const index = Number(n.attrs.get("data-at") ?? 0)
		Object.assign(
			a,
			look(
				{ height: ROW_HEIGHT, radius: 11, background: "card", shadow: "card" },
				{
					absolute: "1",
					left: "0",
					top: "0",
					width: "100%",
					inert: "1",
					shift: "0 " + index * (ROW_HEIGHT + ROW_GAP),
					shiftMs: "230",
				},
			),
		)
		return true
	}
	if (partOf(n, "tab", "tabBar")) {
		resetControl(n, a)
		const selected = option(n, "selected") !== undefined
		Object.assign(
			a,
			look(
				{
					layout: "row",
					gap: 10,
					height: ROW_HEIGHT,
					inset: frame.compact ? [0, 0, 0, 0] : [0, 8, 0, 8],
					radius: 11,
					size: 13.5,
				},
				{ focusRing: numberRow("focusRing", [1, 1], "ink-muted"), hot: "1" },
			),
		)
		delete a.fill
		if (!selected) a.hover = "ink-hover"
		if (frame.compact) a.justify = "center"
		return true
	}
	if (p === "tile" && part(n.parent) === "tab") {
		Object.assign(a, S.tile)
		const pair = TILES.get(option(n, "tint") ?? "") ?? ["#9a9aa2", "#5c5c66"]
		a.linear = `160 ${pair[0]} 0 ${pair[1]} 1`
		const selected = option(n.parent, "selected") !== undefined
		Object.assign(a, selected ? { turn: "-4", scale: "1.06" } : { turn: "0", scale: "1" })
		a.hotPose = numberRow("hotPose", [1.06, -4])
		return true
	}
	if (n.has("icon") && part(n.parent) === "tile") {
		a.color = "#ffffff"
		return true
	}
	if (p === "label" && part(n.parent) === "tab") {
		if (frame.compact) a.hidden = "1"
		else a.shrink = "1"
		return true
	}

	// Settings navigation profile footer button (`ts:item[style=account]`)
	if (t === "item" && option(n, "style") === "account") {
		const tabBarNode = n.parent?.children.find((child) => tag(child) === "tabBar")
		const rows = tabBarNode?.children.filter((child) => part(child) === "tab").length ?? 0
		const above = frame.header + rows * ROW_HEIGHT + Math.max(0, rows - 1) * ROW_GAP + 12
		a["margin-top"] = String(Math.max(0, frame.height - above - 44 - 12))
		return true
	}
	if (partOf(n, "control", "item") && option(n.parent, "style") === "account") {
		delete a.fill
		Object.assign(
			a,
			look(
				{
					layout: "row",
					gap: 10,
					inset: frame.compact ? [8, 0, 8, 0] : [8, 8, 8, 8],
					radius: 11,
					size: 13.5,
					hover: "hover",
				},
				{ focusRing: FOCUS },
			),
		)
		if (frame.compact) a.justify = "center"
		return true
	}
	if (
		part(n) === "title" &&
		part(n.parent) === "control" &&
		option(n.parent?.parent, "style") === "account"
	) {
		if (frame.compact) a.hidden = "1"
		else a.shrink = "1"
		return true
	}

	// Settings right panel container & header
	if (
		t === "stack" &&
		tag(n.parent) === "stack" &&
		part(n.parent?.parent) === "panel" &&
		tag(n.parent?.parent?.parent) === "sheet"
	) {
		Object.assign(a, {
			axis: "column",
			expand: "1",
			before: numberRow("before", [-1, 0, null, 0, 1, null, null], DIVIDER),
		})
		return true
	}
	if (
		t === "stack" &&
		option(n, "axis") === "horizontal" &&
		tag(n.parent) === "stack" &&
		tag(n.parent?.parent) === "stack" &&
		part(n.parent?.parent?.parent) === "panel"
	) {
		Object.assign(
			a,
			look(
				{ layout: "row", justify: "between", inset: [0, frame.gutter - 6, 0, frame.gutter] },
				{ height: String(frame.header), align: "center" },
			),
		)
		return true
	}
	if (
		t === "heading" &&
		tag(n.parent) === "stack" &&
		tag(n.parent?.parent) === "stack" &&
		tag(n.parent?.parent?.parent) === "stack" &&
		part(n.parent?.parent?.parent?.parent) === "panel"
	) {
		Object.assign(a, look({ size: 22, weight: 650, tracking: -0.55 }))
		return true
	}
	if (
		t === "button" &&
		option(n, "circle") !== undefined &&
		tag(n.parent) === "stack" &&
		tag(n.parent?.parent) === "stack" &&
		tag(n.parent?.parent?.parent) === "stack" &&
		part(n.parent?.parent?.parent?.parent) === "panel"
	) {
		resetControl(n, a)
		Object.assign(
			a,
			look(
				{
					layout: "row",
					justify: "center",
					width: 28,
					height: 28,
					radius: 14,
					foreground: "muted",
					hover: "line",
				},
				{ pressScale: "0.96", focusRing: FOCUS },
			),
		)
		return true
	}

	if (t === "scroll" && option(n, "inset") === "page") {
		Object.assign(a, S.page, {
			"padding-top": "4",
			"padding-right": String(frame.gutter),
			"padding-bottom": "28",
			"padding-left": String(frame.gutter),
		})
		return true
	}

	// Bark mark (About hero or Nav badge)
	if (p === "barkMark") {
		const surface = option(n, "surface")
		if (surface === "about") Object.assign(a, S.aboutMark)
		else if (surface === "nav") Object.assign(a, S.navMark)
		return true
	}
	if (n.has("mark") && part(n.parent) === "barkMark") {
		const surface = option(n.parent, "surface")
		const size = surface === "about" ? "34" : "20"
		Object.assign(a, { width: size, height: size, color: "#ffffff" })
		return true
	}

	// Tinted gradient tile (settings nav / mod tiles)
	if (p === "barkTile") {
		Object.assign(a, S.tile)
		const inCatalog =
			option(n.parent, "ts-slot") === "leading" &&
			tag(n.parent?.parent?.parent?.parent) === "grid" &&
			option(n.parent?.parent?.parent?.parent, "density") === "tight"
		if (inCatalog) Object.assign(a, { width: "34", height: "34", radius: "10" })
		else if (option(n, "large") !== undefined)
			Object.assign(a, { width: "44", height: "44", radius: "12" })
		if (option(n, "letter") !== undefined) Object.assign(a, { size: "14", weight: "700" })
		const pair = TILES.get(option(n, "tint") ?? "")
		if (pair) a.linear = `160 ${pair[0]} 0 ${pair[1]} 1`
		return true
	}
	if (n.has("icon") && n.parent !== undefined && part(n.parent) === "barkTile") {
		const tile = n.parent
		const inCatalog =
			option(tile.parent, "ts-slot") === "leading" &&
			tag(tile.parent?.parent?.parent?.parent) === "grid" &&
			option(tile.parent?.parent?.parent?.parent, "density") === "tight"
		if (inCatalog) Object.assign(a, { width: "20", height: "20", color: "#ffffff" })
		else if (option(tile, "large") !== undefined)
			Object.assign(a, { width: "24", height: "24", color: "#ffffff" })
		else Object.assign(a, { color: "#ffffff" })
		return true
	}

	// Profile mark in Profiles page or Settings nav footer
	if (p === "profileMark") {
		const inNav = option(n.parent?.parent?.parent, "style") === "account"
		if (inNav) {
			Object.assign(
				a,
				look(
					{ width: 28, height: 28, radius: 14, align: "center", justify: "center", size: 14 },
					{ shadows: `0 0 0 1 ${DIVIDER} inset` },
				),
			)
			if (state) Object.assign(a, themed(shownTheme(state).backdrop))
		} else {
			Object.assign(a, S.profileIcon)
			const id = n.attrs.get("data-theme")
			const theme = id ? state?.themes.find((each) => each.id === id) : undefined
			if (theme && state)
				Object.assign(a, backdropPaint(backdropOf(theme, state.appearance)), {
					flat: "1",
					backdrop: "1",
				})
		}
		return true
	}
	if (n.has("profile-glyph") && part(n.parent) === "profileMark") {
		if (option(n.parent?.parent?.parent?.parent, "style") === "account") a.color = "ink-text"
		return true
	}
	if (n.has("profile-emoji") && part(n.parent) === "profileMark") {
		if (option(n.parent?.parent?.parent?.parent, "style") === "account")
			Object.assign(a, look({ size: 14, leading: 1 }))
		return true
	}

	// Theme swatch
	if (p === "themeSwatch") {
		const columns = themeColumns(frame.content)
		Object.assign(a, {
			radius: "9",
			height: String(((frame.content - (columns - 1) * 14) / columns) * 0.625),
			ring: "#00000024|#ffffff2e",
			ringWidth: "0.5",
			hoverScale: "1.03",
		})
		const id = n.attrs.get("data-theme")
		const theme = id ? state?.themes.find((each) => each.id === id) : undefined
		if (theme && state)
			Object.assign(a, backdropPaint(backdropOf(theme, state.appearance)), { flat: "1", backdrop: "1" })
		const item = n.parent?.parent?.parent
		if (option(item, "selected") !== undefined) a.shadows = SELECTION_RING("ink-palette")
		else
			a.after = numberRow(
				"after",
				[0, 0, 0, 0, null, null, 9],
				"#00000000",
				"0.5",
				"#00000024|#ffffff2e",
			)
		return true
	}

	// Grids: theme swatches (regular), Bark Store mod catalog (tight), popular extensions (relaxed)
	if (t === "grid") {
		const density = option(n, "density")
		if (density === "tight")
			Object.assign(a, {
				columns: String(Math.max(1, Math.min(columnsOf(frame.content, 224), n.children.length))),
				gap: "8",
			})
		else if (density === "relaxed")
			Object.assign(a, { columns: String(columnsOf(frame.content, 230)), gap: "8" })
		else Object.assign(a, { columns: String(themeColumns(frame.content)), gap: "14" })
		return true
	}
	if (t === "item" && tag(n.parent) === "grid") {
		const index = n.parent?.children.indexOf(n) ?? 0
		const catalog = option(n.parent, "density") === "tight"
		Object.assign(a, { axis: "column", hoverGroup: "1", shrink: "1" })
		if (!catalog && index >= themeColumns(frame.content)) a["margin-top"] = "2"
		return true
	}
	if (partOf(n, "control", "item") && tag(n.parent?.parent) === "grid") {
		delete a.fill
		if (option(n.parent?.parent, "density") === "tight") {
			Object.assign(a, {
				axis: "row",
				align: "flex-start",
				gap: "10",
				"padding-top": "10",
				"padding-right": "11",
				"padding-bottom": "9",
				"padding-left": "13",
				radius: "12",
				fill: "ink-key",
				color: "ink-text",
				hoverFill: "ink-hover",
				pressFill: "ink-pressed",
				focusRing: numberRow("focusRing", [2, 1], "ink-accent"),
			})
		} else {
			Object.assign(a, {
				axis: "column",
				gap: "6",
				radius: "9",
				color: "ink-text",
				shrink: "1",
				focusRing: FOCUS,
			})
		}
		return true
	}
	if (
		part(n) === "words" &&
		part(n.parent) === "control" &&
		tag(n.parent?.parent?.parent) === "grid" &&
		option(n.parent?.parent?.parent, "density") === "tight"
	) {
		Object.assign(a, { axis: "column", gap: "2", expand: "1", shrink: "1" })
		return true
	}
	if (
		part(n) === "title" &&
		(part(n.parent) === "control" || part(n.parent) === "words") &&
		(tag(n.parent?.parent?.parent) === "grid" || tag(n.parent?.parent?.parent?.parent) === "grid")
	) {
		const grid =
			tag(n.parent?.parent?.parent) === "grid"
				? n.parent?.parent?.parent
				: n.parent?.parent?.parent?.parent
		if (option(grid, "density") === "tight")
			Object.assign(a, { size: "13", weight: "600", leading: String(18 / 13) })
		else Object.assign(a, { size: "12", shrink: "1" })
		return true
	}
	if (
		part(n) === "subtitle" &&
		part(n.parent) === "words" &&
		tag(n.parent?.parent?.parent?.parent) === "grid"
	) {
		Object.assign(a, S.rowDetail)
		return true
	}
	if (
		option(n, "ts-slot") === "trailing" &&
		part(n.parent) === "control" &&
		tag(n.parent?.parent?.parent) === "grid" &&
		option(n.parent?.parent?.parent, "density") === "tight"
	) {
		const installed = option(n.parent?.parent, "selected") !== undefined
		Object.assign(a, {
			width: "23",
			height: "23",
			radius: "11.5",
			align: "center",
			justify: "center",
			"margin-top": "-2",
			color: installed ? "ink-muted" : "ink-text",
		})
		if (!installed) Object.assign(a, { fill: "ink-card", groupFill: "ink-accent" })
		return true
	}
	if (
		t === "icon" &&
		option(n.parent, "ts-slot") === "trailing" &&
		tag(n.parent?.parent?.parent?.parent) === "grid"
	) {
		const installed = option(n.parent?.parent?.parent, "selected") !== undefined
		Object.assign(a, { width: "15", height: "15" })
		if (!installed) a.hoverColor = "ink-palette"
		return true
	}
	if (
		t === "button" &&
		option(n.parent, "ts-slot") === "actions" &&
		tag(n.parent?.parent?.parent?.parent) === "grid"
	) {
		resetControl(n, a)
		Object.assign(a, S.themeDelete)
		return true
	}
	if (n.has("icon") && tag(n.parent) === "button" && option(n.parent?.parent, "ts-slot") === "actions") {
		Object.assign(a, { width: "12", height: "12", color: "#ffffff" })
		return true
	}

	// ChoiceGroup (segmented controls, layout window previews & App Icon card grid)
	if (t === "choiceGroup") {
		if (option(n, "style") === "cards") Object.assign(a, { axis: "column" })
		else Object.assign(a, { axis: "row" })
		return true
	}
	if (partOf(n, "choices", "choiceGroup")) {
		if (option(n.parent, "style") === "cards") {
			const hasPreview = n.children.some((c) => c.children.some((g) => part(g) === "windowPreview"))
			if (hasPreview) Object.assign(a, { axis: "row", gap: "14", padding: "4" })
			else
				Object.assign(a, S.appIcons, {
					columns: String(Math.max(1, Math.floor((frame.content - 16) / 74))),
				})
		} else Object.assign(a, S.track)
		return true
	}
	if (part(n) === "choice" && part(n.parent) === "choices") {
		resetControl(n, a)
		const cards = option(n.parent?.parent, "style") === "cards"
		if (cards) {
			const hasPreview = n.children.some((c) => part(c) === "windowPreview")
			if (hasPreview) {
				Object.assign(a, {
					axis: "column",
					align: "center",
					gap: "8",
					size: "12",
					color: option(n, "selected") !== undefined ? "ink-text" : "ink-muted",
					hoverGroup: "1",
					focusRing: FOCUS,
				})
				delete a.fill
			} else {
				Object.assign(a, S.appIcon, { shrink: "1" })
				delete a.fill
				if (option(n, "selected") !== undefined) a.color = "ink-text"
			}
		} else {
			Object.assign(a, S.segment)
			if (option(n, "selected") !== undefined) Object.assign(a, S.segmentOn)
			else delete a.fill
		}
		return true
	}
	if (p === "windowPreview" && part(n.parent) === "choice") {
		const tight = frame.content < 520
		Object.assign(a, S.windowPreview, { width: String(tight ? 74 : 86) })
		if (option(n.parent, "selected") !== undefined) a.shadows = SELECTION_RING(SURFACE)
		else {
			a.after = numberRow("after", [0, 0, 0, 0, null, null, 9], "#00000000", "1", DIVIDER)
			a.groupBox = numberRow("groupBox", [-2, -2, -2, -2, null, null, 11], "#00000000", "2", "ink-line")
		}
		if (state) Object.assign(a, backdropPaint(shownTheme(state).backdrop), { flat: "1", backdrop: "1" })
		return true
	}
	if (part(n.parent) === "windowPreview") {
		const tight = frame.content < 520
		const width = tight ? 74 : 86
		const layout = n.parent?.attrs.get("data-layout")
		const unified = layout === "Unified"
		const at = (left: number, top: number, wide: number, tall?: number) => {
			Object.assign(a, { absolute: "1", left: String(left), top: String(top), width: String(wide) })
			if (tall !== undefined) a.height = String(tall)
		}
		if (p === "windowPage") {
			Object.assign(a, S.windowPage)
			at(26, unified ? 15 : 4, width - 30, unified ? 35 : 46)
		} else if (p === "windowTabs") {
			Object.assign(a, S.windowTabs)
			at(5, 17, 16)
		} else if (p === "windowAddress") {
			Object.assign(a, S.windowAddress)
			if (layout === "Sidebar") at(4, 8, 18)
			else if (unified) at(20, 5, width - 40)
			else at(32, 8, width - 42)
		}
		return true
	}
	if (p === "picture" && part(n.parent) === "choice") {
		Object.assign(a, S.appIconPicture)
		if (option(n.parent, "selected") !== undefined)
			Object.assign(a, {
				before: numberRow("before", [0, 0, 0, 0, null, null, 15], "#00000000", "2", "ink-text"),
				after: numberRow("after", [2, 2, 2, 2, null, null, 13], "#00000000", "2", "ink-palette"),
			})
		return true
	}
	if (n.tag === "img" && part(n.parent) === "picture") {
		Object.assign(a, { width: "52", height: "52" })
		return true
	}
	if (p === "check" && part(n.parent) === "picture") {
		Object.assign(a, S.appIconCheck)
		return true
	}
	if (n.has("icon") && part(n.parent) === "check") {
		Object.assign(a, { width: "11", height: "11", color: "ink-palette" })
		return true
	}
	if (p === "name" && part(n.parent) === "choice") {
		Object.assign(a, S.appIconName)
		return true
	}
	if (t === "image") {
		Object.assign(a, S.appIconHero)
		return true
	}
	if (p === "shortcut" && tag(n.parent) === "button") {
		Object.assign(a, { axis: "row", gap: "3" })
		return true
	}
	if (n.tag === "kbd" && part(n.parent) === "shortcut") {
		Object.assign(a, S.kbd)
		return true
	}

	// Section (Settings group)
	if (t === "section") {
		Object.assign(a, { axis: "column", gap: "0", "margin-bottom": "24" })
		return true
	}
	if (partOf(n, "title", "section")) {
		if (n.children.every((c) => c.text === "")) a.hidden = "1"
		else Object.assign(a, S.groupTitle)
		return true
	}
	if (partOf(n, "content", "section")) {
		Object.assign(a, { axis: "column", gap: "0" })
		return true
	}

	// Card frame (`surface` defaults to "card" and is omitted from the wire)
	if (t === "frame" && (option(n, "surface") === undefined || option(n, "surface") === "card")) {
		if (tag(n.parent) === "grid" && option(n.parent, "density") === "relaxed") {
			Object.assign(a, S.card, { axis: "row", gap: "10", align: "center", padding: "13" })
		} else {
			Object.assign(a, S.card)
			if (tag(n.parent) === "scroll" || tag(n.parent) === "stack") a.width = "100%"
		}
		return true
	}

	// Property row inside a Settings card
	if (t === "property") {
		Object.assign(a, S.row, { align: "center" })
		if (n.parent?.children[0] !== n) Object.assign(a, { ruleTop: DIVIDER, "padding-top": "13" })
		return true
	}
	if (partOf(n, "text", "property")) {
		Object.assign(a, S.rowText)
		return true
	}
	if (partOf(n, "label", "property")) {
		Object.assign(a, S.rowLabel)
		return true
	}
	if (partOf(n, "description", "property")) {
		Object.assign(a, S.rowDetail)
		return true
	}
	if (partOf(n, "value", "property")) {
		Object.assign(a, S.rowControl)
		return true
	}

	// Switch toggle
	if (t === "toggle" && option(n, "style") !== "checkbox") {
		resetControl(n, a)
		const on = option(n, "checked") !== undefined
		Object.assign(a, S.switchTrack)
		if (on) Object.assign(a, { fill: "ink-accent", justify: "end" })
		else a.justify = "start"
		if (option(n, "disabled") !== undefined) a.opacity = "0.45"
		return true
	}
	if (partOf(n, "knob", "toggle")) {
		Object.assign(a, S.switchKnob)
		return true
	}

	// Buttons in Settings
	if (t === "button") {
		resetControl(n, a)
		const variant = option(n, "variant") ?? "primary"
		if (option(n, "iconOnly") !== undefined) {
			Object.assign(a, S.iconButton)
		} else if (variant === "chip") {
			Object.assign(
				a,
				look(
					{
						layout: "row",
						gap: 3,
						inset: [2, 6, 2, 6],
						radius: 6,
						background: "key",
						foreground: "muted",
						size: 11,
					},
					{ minHeight: "23", hoverFill: "ink-hover", focusRing: FOCUS },
				),
			)
			if (option(n, "selected") !== undefined) Object.assign(a, { fill: "ink-card", color: "ink-text" })
		} else {
			Object.assign(a, S.button)
			if (n.children.some((c) => c.has("icon"))) a.gap = "7"
			if (variant === "primary") {
				Object.assign(a, {
					fill: "ink-text",
					color: "ink-palette",
					hoverFill: "ink-text+ink-palette@0.86",
				})
				delete a.shadows
			} else if (variant === "danger") {
				Object.assign(a, { fill: "#bf3029", color: "#ffffff", hoverFill: "#a3211b" })
				delete a.shadows
			} else if (variant === "ghost") {
				delete a.fill
				delete a.shadows
				Object.assign(a, { color: "ink-muted" })
			}
			if (option(n, "destructive") !== undefined) Object.assign(a, { color: "#b32922|#ff9685" })
		}
		if (option(n, "disabled") !== undefined || n.attrs.has("disabled")) {
			a.opacity = "0.46"
			delete a.hoverFill
			delete a.pressScale
		}
		return true
	}
	if (n.has("icon") && tag(n.parent) === "button") {
		const variant = option(n.parent, "variant")
		if (variant === "chip") {
			Object.assign(a, { width: "12", height: "12" })
			if (option(n.parent, "selected") === undefined) a.opacity = "0"
		} else if (option(n.parent, "iconOnly") === undefined) {
			Object.assign(a, { width: "15", height: "15" })
		}
		return true
	}

	// Native select & its options
	if (t === "select") {
		resetControl(n, a)
		const { options, chosen } = choicesOf(n)
		Object.assign(a, S.button, {
			select: numberRow("select", [...SELECT_FACE]),
			chosen: chosen?.children.map((c) => c.text).join("") ?? "",
			sizer: options.map((each) => each.children.map((c) => c.text).join("")).join("\n"),
		})
		if (n.attrs.has("expanded")) a.expanded = "1"
		if (option(n, "disabled") !== undefined || n.attrs.has("disabled")) {
			a.opacity = "0.46"
			delete a.hoverFill
			delete a.pressScale
		}
		return true
	}
	if (n.tag === "option" && n.parent && tag(n.parent) === "select") {
		const selected = choicesOf(n.parent).chosen === n
		for (const key of BOX) delete a[key]
		for (const side of SIDES) delete a["padding-" + side]
		if (n.parent.attrs.has("expanded")) {
			Object.assign(
				a,
				nativeStyle(
					{
						layout: "row",
						height: 28,
						inset: [0, 8, 0, 26],
						radius: 7,
						foreground: "text",
						size: 13,
					},
					false,
				),
				{ check: selected ? "1" : "0" },
			)
		} else if (!selected) a.hidden = "1"
		Object.assign(a, { option: "1", label: n.label() })
		return true
	}

	// Range slider
	if (t === "slider") {
		Object.assign(a, S.slider)
		return true
	}
	if (partOf(n, "input", "slider")) {
		resetControl(n, a)
		delete a.opacity
		Object.assign(a, {
			width: "140",
			height: "16",
			slider: numberRow("slider", [8, 16]),
			range: n.attrs.get("value") ?? "0",
			min: n.attrs.get("min") ?? "0",
			max: n.attrs.get("max") ?? "100",
			step: n.attrs.get("step") ?? "1",
		})
		if (n.attrs.has("disabled"))
			Object.assign(a, {
				sliderFade: "0.4",
				sliderFill: "ink-text+ink-palette@0.22|ink-text+ink-palette@0.42",
				sliderTrack: "ink-text+ink-palette@0.02|ink-text+ink-palette@0.12",
				sliderEdge: "ink-text+ink-palette@0.18|ink-text+ink-palette@0.32",
			})
		else
			Object.assign(a, {
				sliderTrack: "ink-text+ink-palette@0.07|ink-text+ink-palette@0.14",
				sliderEdge: "ink-text+ink-palette@0.32|ink-text+ink-palette@0.48",
			})
		return true
	}
	if (partOf(n, "value", "slider")) {
		Object.assign(a, S.sliderValue)
		return true
	}

	// Badge (e.g., "Active" / "Cleared" status)
	if (t === "badge") {
		Object.assign(a, S.badge)
		return true
	}
	if (n.has("icon") && tag(n.parent) === "badge") {
		Object.assign(a, { width: "14", height: "14", color: "ink-accent" })
		return true
	}

	// Text fields inside Settings cards (standalone or inside an inline search/keyword/route input bar)
	if (t === "textField") {
		const inBar =
			tag(n.parent) === "stack" &&
			option(n.parent, "axis") === "horizontal" &&
			n.parent?.children.some((c) => tag(c) === "icon" || tag(c) === "ext")
		if (inBar) Object.assign(a, { axis: "row", expand: "1" })
		else Object.assign(a, S.storeField)
		return true
	}
	if (t === "textArea") {
		Object.assign(a, { axis: "column" })
		return true
	}
	if (partOf(n, "label", "textField") || partOf(n, "label", "textArea")) {
		a.hidden = "1"
		return true
	}
	if (partOf(n, "input", "textField")) {
		resetControl(n, a)
		Object.assign(a, {
			height: "28",
			expand: "1",
			size: "13",
			color: "ink-text",
			caret: "ink-accent",
			selection: "ink-accent",
			selectionInk: "ink-palette",
			placeholderInk: "ink-muted",
		})
		return true
	}
	if (partOf(n, "input", "textArea")) {
		resetControl(n, a)
		Object.assign(a, {
			height: "198",
			fill: "ink-card",
			clip: "1",
			radius: "9",
			padding: "10",
			size: "12.5",
			color: "ink-text",
			caret: "ink-accent",
			selection: "ink-accent",
			selectionInk: "ink-palette",
			placeholderInk: "ink-muted",
			border: DIVIDER,
		})
		return true
	}

	// Banner inline alerts (Sync problem, mismatch, Privacy clear summary, Extensions install notes)
	if (t === "banner") {
		if (tag(n.parent) === "stack" && partOf(n.parent?.parent, "content", "section")) {
			Object.assign(a, S.rowDetail, { shrink: "1" })
		} else {
			Object.assign(a, S.note)
			const tone = option(n, "tone")
			if (tone === "danger") a.color = "#c4321f|#ff7a66"
			else if (tone === "success") a.color = "#17803d|#4fe07a"
		}
		return true
	}
	if (partOf(n, "description", "banner")) {
		if (tag(n.parent?.parent) === "stack" && partOf(n.parent?.parent?.parent, "content", "section"))
			Object.assign(a, S.rowDetail, { shrink: "1" })
		return true
	}

	// Empty state in Settings
	if (t === "emptyState") {
		Object.assign(a, S.empty, { gap: "12" })
		return true
	}
	if (n.has("icon") && tag(n.parent) === "emptyState") {
		Object.assign(a, { width: "30", height: "30" })
		return true
	}

	// Stacks & headings & text in Settings
	if (t === "stack") {
		if (option(n, "axis") === "horizontal") {
			const density = option(n, "density")
			const isGroupFoot = partOf(n.parent, "content", "section")
			const isFieldBar = n.children.some((c) => tag(c) === "textField")
			const isTabRow =
				tag(n.parent) === "scroll" &&
				option(n, "wrap") !== undefined &&
				n.children.some((c) => tag(c) === "choiceGroup")
			const isSectionLine =
				option(n, "wrap") !== undefined && n.children.some((c) => tag(c) === "heading")
			const isCardRow =
				tag(n.parent) === "frame" &&
				(option(n.parent, "surface") === undefined || option(n.parent, "surface") === "card")
			const isCompanion =
				tag(n.parent) === "scroll" && option(n, "wrap") !== undefined && !isTabRow && !isSectionLine
			if (isGroupFoot) {
				Object.assign(a, {
					axis: "row",
					align: "center",
					gap: "12",
					"margin-top": "14",
					justify: n.children.length > 1 ? "between" : "end",
				})
			} else if (isTabRow) {
				Object.assign(a, {
					axis: "row",
					justify: "between",
					align: "center",
					gap: "10",
					flexWrap: "1",
					"margin-bottom": "14",
				})
			} else if (isSectionLine) {
				Object.assign(a, {
					axis: "row",
					justify: "between",
					align: "center",
					gap: "10",
					flexWrap: "1",
					"margin-bottom": "8",
					color: "ink-muted",
					size: "11.5",
				})
			} else if (isCompanion) {
				Object.assign(
					a,
					look(
						{
							layout: "row",
							justify: "between",
							gap: 10,
							margin: [0, 0, 14, 0],
							inset: [12, 14, 12, 14],
							radius: 10,
							background: "key",
						},
						{ flexWrap: "1", align: "center" },
					),
				)
			} else if (isCardRow) {
				Object.assign(a, S.row, { align: "center" })
				if (n.parent?.children[0] !== n) Object.assign(a, { ruleTop: DIVIDER, "padding-top": "13" })
			} else if (isFieldBar) {
				const isStoreSearch = tag(n.parent) === "stack" && tag(n.parent?.parent) === "scroll"
				if (isStoreSearch)
					Object.assign(a, S.storeField, {
						"margin-top": "0",
						"margin-bottom": "17",
						"padding-right": "6",
					})
				else {
					Object.assign(a, S.storeField)
					if (tag(n.parent) === "stack" && tag(n.parent?.parent) === "frame") delete a["margin-top"]
				}
			} else {
				Object.assign(a, {
					axis: "row",
					gap: density === "relaxed" ? "14" : density === "tight" ? "4" : "8",
				})
				if (option(n, "align") === "center") a.align = "center"
				if (option(n, "wrap") !== undefined) a.flexWrap = "1"
				// About header stack at top of About page
				if (n.children.some((c) => part(c) === "barkMark")) a["margin-bottom"] = "20"
				// Store / Detail header row fills its card width
				if (n.children.some((c) => part(c) === "barkTile" && option(c, "large") !== undefined))
					a.width = "100%"
			}
		} else {
			if (
				tag(n.parent) === "frame" &&
				(option(n.parent, "surface") === undefined || option(n.parent, "surface") === "card")
			) {
				if (tag(n.parent?.parent) === "grid") {
					Object.assign(a, { axis: "column", gap: "2", expand: "1", shrink: "1" })
				} else {
					const isSingleCardBody = n.parent?.children.length === 1
					if (isSingleCardBody) {
						Object.assign(a, {
							axis: "column",
							align: option(n, "align") === "start" ? "flex-start" : "stretch",
							gap: option(n, "density") === "relaxed" ? "14" : "10",
							padding: option(n, "density") === "relaxed" ? "19" : "16",
						})
					} else {
						Object.assign(a, {
							axis: "column",
							align: "stretch",
							gap: "8",
							"margin-left": "16",
							"margin-right": "16",
							"padding-top": "12",
							"padding-bottom": "12",
						})
						if (n.parent?.children[0] !== n)
							Object.assign(a, { ruleTop: DIVIDER, "padding-top": "13" })
					}
				}
			} else {
				const inRow = tag(n.parent) === "stack" && option(n.parent, "axis") === "horizontal"
				Object.assign(a, {
					axis: "column",
					gap: option(n, "density") === "tight" ? "2" : "8",
				})
				if (inRow) Object.assign(a, { expand: "1", shrink: "1" })
				if (option(n, "align") === "start") a.align = "flex-start"
			}
		}
		return true
	}
	if (t === "heading") {
		const inSectionLine =
			tag(n.parent) === "stack" &&
			option(n.parent, "axis") === "horizontal" &&
			option(n.parent, "wrap") !== undefined
		if (inSectionLine)
			Object.assign(a, {
				size: "12",
				weight: "650",
				color: "ink-text",
				"margin-bottom": "0",
				tracking: "-0.18",
			})
		else Object.assign(a, { size: "16", weight: "650" })
		return true
	}
	if (t === "text") {
		if (option(n, "role") === "kbd") Object.assign(a, S.kbd)
		else if (option(n, "role") === "caption") Object.assign(a, S.measure)
		else if (tag(n.parent) === "scroll") Object.assign(a, S.intro)
		else if (partOf(n.parent, "content", "section"))
			Object.assign(a, S.intro, { "margin-top": "-4", "margin-bottom": "12" })
		else if (option(n, "tone") === "muted") Object.assign(a, S.rowDetail)
		else if (option(n, "tone") === "danger") Object.assign(a, S.note, { color: "#c4321f|#ff7a66" })
		else if (option(n, "strong") !== undefined) Object.assign(a, S.rowLabel)
		return true
	}

	return false
}
