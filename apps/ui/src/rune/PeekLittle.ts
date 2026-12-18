/**
 * Peek's card and a Little Arc's toolbar (`Peek.ts`, `LittleArc.ts`) as Rune draws them: a recipe for each
 * `.peek-*` and `.little-arc-*` part. The two share a button (`.peek-open,
 * .little-arc-open`), so they share this file. The icon buttons, the favicon and the traffic lights'
 * room are the main window's own parts and are drawn by its recipes (`Styles.ts`).
 */
import { type BrowserState, LITTLE_ARC_TOOLBAR_HEIGHT, PEEK_HEADER_HEIGHT } from "@bark/protocol"
import type { Node } from "./Host.ts"
import { nativeStyle, type ShellStyle } from "./Styles.ts"
import { numberRow } from "./Wire.ts"

type Size = { width: number; height: number }
type Attributes = Record<string, string>

/** `@media (max-width: 520px)`: at the window's narrowest the keys go, and the title has their room. */
const NARROW = 520
/** `.little-arc::after`: the page's place under the toolbar, 8 in from the window's other sides. */
const PAGE = { side: 8, radius: 8 }

/** `.peek-open, .little-arc-open`: a button on the field colour, ringed with a hairline. */
const open: ShellStyle = {
	layout: "row",
	gap: 6,
	height: 28,
	inset: [0, 10, 0, 10],
	radius: 7,
	weight: 600,
	background: "field",
	ring: "line",
}

const recipes = new Map<string, Attributes>(
	Object.entries({
		"little-arc-toolbar": {
			layout: "row",
			gap: 2,
			height: LITTLE_ARC_TOOLBAR_HEIGHT,
			inset: [0, 8, 0, 4],
			windowDrag: true,
		},
		// The title and what the toolbar says share one place. Only one of the two is drawn at a time.
		"little-arc-site": { layout: "row", expand: true, inset: [0, 8, 0, 8] },
		"little-arc-page": { layout: "row", gap: 8, expand: true },
		"little-arc-said": { layout: "row", justify: "center", expand: true },
		"little-arc-title": { weight: 600 },
		"little-arc-address": { foreground: "muted" },
		"little-arc-open": { ...open, inset: [0, 4, 0, 10], margin: [0, 0, 0, 4] },
		"little-arc-keys": { layout: "row", gap: 2 },
		// What was just done, in place of the title for a moment: the toast's pill, risen into the toolbar.
		"little-arc-toast": {
			layout: "row",
			gap: 6,
			height: 26,
			inset: [0, 12, 0, 10],
			radius: 8,
			weight: 600,
			background: "field",
			ring: "line",
		},
		"peek-header": { layout: "row", gap: 6, height: PEEK_HEADER_HEIGHT, inset: [0, 6, 0, 14] },
		"peek-heading": { layout: "row", gap: 8, expand: true },
		"peek-title": { weight: 600 },
		"peek-address": { foreground: "muted" },
		"peek-open": open,
	} satisfies Record<string, ShellStyle>).map(([name, style]) => [name, nativeStyle(style, false)]),
)

/** What the button recipe of the main window's panels gives every button, which these two replace. */
const BUTTON = ["hover", "press", "padding-top", "padding-right", "padding-bottom", "padding-left"] as const

const PEEK_CLOSE = nativeStyle(
	{
		layout: "row",
		justify: "center",
		width: 28,
		height: 28,
		radius: 7,
		foreground: "muted",
		hover: "hover",
		press: "pressed",
		hoverForeground: "text",
	},
	false,
)

const tsTag = (n: Node | undefined) => n?.attrs.get("data-ts")
const tsOption = (n: Node | undefined, name: string) => n?.attrs.get(`data-${name}`)
const inPeekCard = (n: Node) => {
	for (let up = n.parent; up !== undefined; up = up.parent) if (up.has("peek-card")) return true
	return false
}

/** A part of Peek or of a Little Arc's toolbar. `a` holds what the panels' shared recipes gave it. */
export function peekLittleStyle(n: Node, a: Attributes, { width: w }: Size, state: BrowserState | null) {
	const classes = n.style?.classes ?? []
	const has = (name: string) => classes.includes(name)
	const inside = (name: string) => Boolean(n.parent?.has(name))
	if (inPeekCard(n)) {
		const t = tsTag(n)
		if (t === "stack" && n.parent?.has("peek-card")) {
			Object.assign(a, recipes.get("peek-header"))
			return
		}
		if (t === "stack" && tsTag(n.parent) === "stack" && n.parent?.parent?.has("peek-card")) {
			Object.assign(a, recipes.get("peek-heading"), { clip: "1" })
			return
		}
		if (t === "text") {
			if (tsOption(n, "strong") !== undefined) {
				Object.assign(a, recipes.get("peek-title"), { clip: "1", shrink: "1" })
				if (tsOption(n, "tone") === "muted") a.opacity = "0.6"
				return
			}
			if (tsOption(n, "tone") === "muted") {
				Object.assign(a, recipes.get("peek-address"))
				return
			}
		}
		if (t === "button") {
			for (const key of BUTTON) delete a[key]
			Object.assign(a, PEEK_CLOSE)
			return
		}
	}
	if (has("little-arc")) {
		// The page's frame: its shadow shows around the page the shell lays over it.
		const { side, radius } = PAGE
		a.after = numberRow(
			"after",
			[side, LITTLE_ARC_TOOLBAR_HEIGHT, side, side, null, null, radius],
			"-",
			"-",
			"-",
			"page",
		)
		// `.little-arc::after { corner-shape: round }`: the frame sits flush with the page's own corners.
		a.corners = "round"
	}
	if (has("peek-scrim")) {
		Object.assign(a, { absolute: "1", left: "0", top: "0", width: "100%", height: "100%", fill: "scrim" })
	}
	if (has("peek-card") && state?.peek) {
		const { x, y, width, height } = state.peek.frame
		Object.assign(a, { absolute: "1", left: String(x), top: String(y) })
		Object.assign(
			a,
			nativeStyle({ width, height, background: "palette", radius: 12, shadow: "palette" }, false),
		)
	}
	// Its shortcut, in the palette's keys at the button's size.
	if (n.tag === "kbd" && inside("little-arc-keys")) a.fill = "ink-palette"
	if (has("icon") && (inside("peek-open") || inside("little-arc-toast"))) {
		a.width = a.height = "14"
		if (inside("little-arc-toast")) a.color = "ink-muted"
	}
	if (has("toast-text") && inside("little-arc-toast")) a.shrink = "1"
	const named = classes.filter((name) => recipes.has(name))
	if (!named.length) return
	if (
		(has("little-arc-keys") && w <= NARROW) ||
		(has("little-arc-page") && inside("saying")) ||
		(has("little-arc-said") && !inside("saying"))
	) {
		a.hidden = "1"
		return
	}
	if (n.tag === "button") for (const key of BUTTON) delete a[key]
	for (const name of named) Object.assign(a, recipes.get(name))
	if (has("peek-open") || has("little-arc-open")) {
		// Under the pointer and under a press the field gives way to the theme's own fills for those.
		Object.assign(a, { hoverFill: "ink-hover", pressFill: "ink-pressed" })
		if (has("little-arc-open") && w <= NARROW) a["padding-right"] = "10"
	}
	// A title with no room left shows nothing, where its ellipsis alone would stand outside it.
	if (has("little-arc-site") || has("peek-heading") || has("little-arc-title") || has("peek-title")) {
		a.clip = "1"
	}
	// The title gives way first: the site says where the page is, and it is short.
	if (has("little-arc-title")) a.givesWay = "1"
	if (has("little-arc-address") || has("peek-title") || has("little-arc-toast")) a.shrink = "1"
	if (has("little-arc-said")) a.inert = "1"
	// `.peek-card.loading .peek-title`.
	if (has("peek-title") && n.parent?.parent?.parent?.has("loading")) a.opacity = "0.6"
}
