/**
 * Peek's card and a Little Arc's toolbar (`Peek.ts`, `LittleArc.ts`) as Rune draws them,
 * resolved declaratively from `BarkDesign.ts` (`barkThemes.peek` and `barkThemes.littleArc`).
 */
import { type BrowserState, LITTLE_ARC_TOOLBAR_HEIGHT } from "@bark/protocol"
import type { BrandedStyle } from "@mapletechlabs/tessera/style"
import { barkThemes, peekStyles, resolveStyle } from "./BarkDesign.ts"
import type { Node } from "./Host.ts"
import { nativeStyle } from "./Styles.ts"
import { numberRow } from "./Wire.ts"

type Size = { width: number; height: number }
type Attributes = Record<string, string>

/** `@media (max-width: 520px)`: at the window's narrowest the keys go, and the title has their room. */
const NARROW = 520
/** `.little-arc::after`: the page's place under the toolbar, 8 in from the window's other sides. */
const PAGE = { side: 8, radius: 8 }

// Non-Tessera Little Arc class -> strict Bark style.
const LITTLE_ARC_STYLES = new Map<string, BrandedStyle<"bark">>([
	["little-arc-toolbar", peekStyles.littleArcToolbar],
	["little-arc-site", peekStyles.littleArcSite],
	["little-arc-page", peekStyles.littleArcPage],
	["little-arc-said", peekStyles.littleArcSaid],
	["little-arc-title", peekStyles.littleArcTitle],
	["little-arc-address", peekStyles.littleArcAddress],
	["little-arc-open", peekStyles.littleArcOpen],
	["little-arc-keys", peekStyles.littleArcKeys],
	["little-arc-toast", peekStyles.littleArcToast],
])

// Generic `Panels.ts` button attrs stripped for non-Tessera `.little-arc-open` button.
const BUTTON = ["hover", "press", "padding-top", "padding-right", "padding-bottom", "padding-left"] as const

const tsOption = (n: Node | undefined, name: string) => n?.attrs.get(`data-${name}`)

/** A part of Peek or of a Little Arc's toolbar. */
export function peekLittleStyle(n: Node, a: Attributes, { width: w }: Size, state: BrowserState | null) {
	const classes = n.style?.classes ?? []
	const has = (name: string) => classes.includes(name)
	const inside = (name: string) => Boolean(n.parent?.has(name))

	// 1. Declarative Peek Dialog (`barkThemes.peek`)
	if (n.style?.themeName === "peek") {
		if (has("peek-scrim")) {
			Object.assign(a, {
				absolute: "1",
				left: "0",
				top: "0",
				width: "100%",
				height: "100%",
				fill: "scrim",
			})
			return
		}
		if (has("peek-card") && state?.peek) {
			const { x, y, width, height } = state.peek.frame
			Object.assign(
				a,
				{ absolute: "1", left: String(x), top: String(y) },
				nativeStyle({ width, height, background: "palette", radius: 12, shadow: "palette" }, false),
			)
			return
		}
		if (n.tsStyle !== undefined) {
			const s =
				n.tsStyle === peekStyles.title()
					? peekStyles.title({ loading: tsOption(n, "tone") === "muted" || undefined })
					: n.tsStyle
			Object.assign(a, resolveStyle(s, { theme: barkThemes.peek }))
			return
		}
		if (has("peek-open")) {
			Object.assign(a, resolveStyle(peekStyles.open, { theme: barkThemes.peek }))
			return
		}
		if (has("icon") && inside("peek-open")) {
			a.width = a.height = "14"
		}
		return
	}

	// 2. Little Arc toolbar (`barkThemes.littleArc`)
	if (n.style?.themeName !== undefined) return
	if (has("little-arc")) {
		const { side, radius } = PAGE
		a.after = numberRow(
			"after",
			[side, LITTLE_ARC_TOOLBAR_HEIGHT, side, side, null, null, radius],
			"-",
			"-",
			"-",
			"page",
		)
	}
	if (n.tag === "kbd" && inside("little-arc-keys")) a.fill = "ink-palette"
	if (has("icon") && inside("little-arc-toast")) {
		a.width = a.height = "14"
		a.color = "ink-muted"
	}
	if (has("toast-text") && inside("little-arc-toast")) a.shrink = "1"
	const named = classes.filter((name) => LITTLE_ARC_STYLES.has(name))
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
	for (const name of named) {
		const s = LITTLE_ARC_STYLES.get(name)
		if (s !== undefined) Object.assign(a, resolveStyle(s, { theme: barkThemes.littleArc }))
	}
	if (has("little-arc-open") && w <= NARROW) a["padding-right"] = "10"
}
