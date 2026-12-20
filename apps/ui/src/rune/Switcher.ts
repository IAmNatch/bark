/**
 * The tab switcher (`TabSwitcher.ts`, ⌃⇥) in Arc's measures (RE § Tab switcher, Arc 1.170): a panel centred on the
 * whole window, 16.5 points in at the sides and 16 at the top and bottom, with corners of about 26; cards 180 × 158
 * on a 182 pitch, each a thumbnail 158 × 105 at (11.5, 12) with corners of 6.5 over a row of the favicon (16) and the
 * title (14 points, medium) 8 points after it. The selected card is a grey over the panel, its corners about 8.
 *
 * All visual tokens and part looks come declaratively from `BarkDesign.ts` (`barkThemes.switcher`).
 */
import { barkThemes, resolveStyle, SWITCHER_MEASURES, switcherStyles } from "./BarkDesign.ts"
import type { Node } from "./Host.ts"

type Size = { width: number; height: number }
type Attrs = Record<string, string>

export const SWITCHER = SWITCHER_MEASURES

const tag = (n: Node | undefined) => n?.attrs.get("data-ts")
const part = (n: Node | undefined) => n?.attrs.get("data-ts-part")
const option = (n: Node | undefined, name: string) => n?.attrs.get(`data-${name}`)

const THEME = barkThemes.switcher

/** Whether `n` sits inside the TabSwitcher (`.theme(barkThemes.switcher)`). */
export const inSwitcher = (n: Node): boolean => n.style?.themeName === "switcher"

/** Styles Tessera nodes inside the TabSwitcher (`barkThemes.switcher`). */
export function switcherStyle(n: Node, a: Attrs, { width: w, height: h }: Size): boolean {
	if (n.style?.themeName !== "switcher") return false
	const t = tag(n)
	const p = part(n)

	if (p === "backdrop" && tag(n.parent) === "sheet") {
		Object.assign(a, resolveStyle(switcherStyles.sheetBackdrop, { theme: THEME }))
		return true
	}
	if (p === "panel" && tag(n.parent) === "sheet") {
		const list = n.children.find((child) => tag(child) === "list")
		const count = Math.max(1, list?.children.filter((child) => tag(child) === "item").length ?? 1)
		const width =
			2 * SWITCHER.side + count * SWITCHER.card.pitch - (SWITCHER.card.pitch - SWITCHER.card.width)
		const height = 2 * SWITCHER.top + SWITCHER.card.height
		Object.assign(a, resolveStyle(switcherStyles.sheetPanel, { theme: THEME }), {
			absolute: "1",
			width: String(width),
			height: String(height),
			left: String(Math.max(0, Math.round((w - width) / 2))),
			top: String(Math.max(0, Math.round((h - height) / 2))),
		})
		return true
	}
	if (t === "list") {
		Object.assign(a, resolveStyle(switcherStyles.list, { theme: THEME }))
		return true
	}
	if (p === "start" && tag(n.parent) === "list") {
		Object.assign(a, resolveStyle(switcherStyles.listStart, { theme: THEME }))
		return true
	}
	if (t === "item") {
		Object.assign(a, resolveStyle(switcherStyles.item, { theme: THEME }))
		return true
	}
	if (p === "control" && tag(n.parent) === "item") {
		const current = option(n.parent, "current") !== undefined
		Object.assign(
			a,
			resolveStyle(switcherStyles.itemControl({ current: current || undefined }), { theme: THEME }),
		)
		return true
	}
	if (p === "thumb") {
		Object.assign(a, resolveStyle(switcherStyles.itemThumb, { theme: THEME }))
		return true
	}
	if (n.tag === "img" && part(n.parent) === "thumb") {
		Object.assign(a, resolveStyle(switcherStyles.itemImg, { theme: THEME }))
		return true
	}
	if (p === "fallback") {
		Object.assign(a, resolveStyle(switcherStyles.itemFallback, { theme: THEME }))
		return true
	}
	if (n.has("favicon") && part(n.parent) === "fallback") {
		Object.assign(a, resolveStyle(switcherStyles.itemFallbackIcon, { theme: THEME }))
		return true
	}
	if (p === "title" && part(n.parent) === "control") {
		Object.assign(a, resolveStyle(switcherStyles.itemTitle, { theme: THEME }))
		return true
	}
	if (option(n, "ts-slot") === "trailing") {
		Object.assign(a, resolveStyle(switcherStyles.itemTrailing, { theme: THEME }))
		return true
	}
	if (n.has("favicon") && part(n.parent) === "favicon") {
		Object.assign(a, resolveStyle(switcherStyles.itemFavicon, { theme: THEME }))
		return true
	}
	return true
}
