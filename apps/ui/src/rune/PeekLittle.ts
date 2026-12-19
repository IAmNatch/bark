/**
 * Peek's card and a Little Arc's toolbar (`Peek.ts`, `LittleArc.ts`) as Rune draws them,
 * resolved declaratively from `BarkDesign.ts` (`surface: "peek"` and `surface: "littleArc"`).
 */
import { type BrowserState, LITTLE_ARC_TOOLBAR_HEIGHT } from "@bark/protocol"
import { resolveRole } from "./BarkDesign.ts"
import type { Node } from "./Host.ts"
import { nativeStyle } from "./Styles.ts"
import { numberRow } from "./Wire.ts"

type Size = { width: number; height: number }
type Attributes = Record<string, string>

/** `@media (max-width: 520px)`: at the window's narrowest the keys go, and the title has their room. */
const NARROW = 520
/** `.little-arc::after`: the page's place under the toolbar, 8 in from the window's other sides. */
const PAGE = { side: 8, radius: 8 }

// Non-Tessera Little Arc class -> BarkDesign semantic role name.
const LITTLE_ARC_ROLES = new Map<string, string>(
	Object.entries({
		"little-arc-toolbar": "littleArc.toolbar",
		"little-arc-site": "littleArc.site",
		"little-arc-page": "littleArc.page",
		"little-arc-said": "littleArc.said",
		"little-arc-title": "littleArc.title",
		"little-arc-address": "littleArc.address",
		"little-arc-open": "littleArc.open",
		"little-arc-keys": "littleArc.keys",
		"little-arc-toast": "littleArc.toast",
	}),
)

// Generic `Panels.ts` button attrs stripped for non-Tessera `.little-arc-open` button.
const BUTTON = ["hover", "press", "padding-top", "padding-right", "padding-bottom", "padding-left"] as const

const roleOf = (n: Node | undefined) => n?.attrs.get("data-ts-role")
const tsOption = (n: Node | undefined, name: string) => n?.attrs.get(`data-${name}`)

/** A part of Peek or of a Little Arc's toolbar. */
export function peekLittleStyle(n: Node, a: Attributes, { width: w }: Size, state: BrowserState | null) {
	const classes = n.style?.classes ?? []
	const has = (name: string) => classes.includes(name)
	const inside = (name: string) => Boolean(n.parent?.has(name))

	// 1. Declarative Peek Dialog (`surface: "peek"` — ZERO `inPeekCard` walk, ZERO `delete a[...]`)
	if (n.style?.surface === "peek") {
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
		const role = roleOf(n)
		if (role !== undefined) {
			const loading = role === "peek.title" && tsOption(n, "tone") === "muted"
			Object.assign(
				a,
				resolveRole(role, { surface: "peek", states: loading ? ["loading"] : undefined }),
			)
			return
		}
		if (has("peek-open")) {
			Object.assign(a, resolveRole("peek.open", { surface: "peek" }))
			return
		}
		if (has("icon") && inside("peek-open")) {
			a.width = a.height = "14"
		}
		return
	}

	// 2. Little Arc toolbar (`surface: "littleArc"` roles)
	if (n.style?.surface !== undefined) return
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
		a.corners = "round"
	}
	if (n.tag === "kbd" && inside("little-arc-keys")) a.fill = "ink-palette"
	if (has("icon") && inside("little-arc-toast")) {
		a.width = a.height = "14"
		a.color = "ink-muted"
	}
	if (has("toast-text") && inside("little-arc-toast")) a.shrink = "1"
	const named = classes.filter((name) => LITTLE_ARC_ROLES.has(name))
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
		const roleName = LITTLE_ARC_ROLES.get(name)
		if (roleName !== undefined) Object.assign(a, resolveRole(roleName, { surface: "littleArc" }))
	}
	if (has("little-arc-open") && w <= NARROW) a["padding-right"] = "10"
}
