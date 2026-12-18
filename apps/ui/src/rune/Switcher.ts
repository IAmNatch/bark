/**
 * The tab switcher (`TabSwitcher.ts`, ⌃⇥) in Arc's measures (RE § Tab switcher, Arc 1.170): a panel centred on the
 * whole window, 16.5 points in at the sides and 16 at the top and bottom, with corners of about 26; cards 180 × 158
 * on a 182 pitch, each a thumbnail 158 × 105 at (11.5, 12) with corners of 6.5 over a row of the favicon (16) and the
 * title (14 points, medium) 8 points after it. The selected card is a grey over the panel, its corners about 8.
 */
import type { Node } from "./Host.ts"
import { nativeStyle, type ShellStyle } from "./Styles.ts"

type Size = { width: number; height: number }
type Attrs = Record<string, string>

export const SWITCHER = {
	side: 16.5,
	top: 16,
	card: { width: 180, height: 158, pitch: 182 },
	thumb: { width: 158, height: 105, left: 11.5, top: 12 },
} as const

const tag = (n: Node | undefined) => n?.attrs.get("data-ts")
const part = (n: Node | undefined) => n?.attrs.get("data-ts-part")
const option = (n: Node | undefined, name: string) => n?.attrs.get(`data-${name}`)

const look = (style: ShellStyle, extra: Attrs = {}): Attrs => ({ ...nativeStyle(style, false), ...extra })

const S = {
	panel: look({
		layout: "row",
		gap: SWITCHER.card.pitch - SWITCHER.card.width,
		inset: [SWITCHER.top, SWITCHER.side, SWITCHER.top, SWITCHER.side],
		radius: 26,
		background: "palette",
		shadow: "palette",
		ring: "line",
	}),
	list: look({ layout: "row", gap: SWITCHER.card.pitch - SWITCHER.card.width }),
	card: look({
		layout: "column",
		width: SWITCHER.card.width,
		height: SWITCHER.card.height,
		inset: [SWITCHER.thumb.top, SWITCHER.thumb.left, 0, SWITCHER.thumb.left],
		gap: 0,
		radius: 8,
	}),
	thumb: look(
		{
			layout: "row",
			justify: "center",
			width: SWITCHER.thumb.width,
			height: SWITCHER.thumb.height,
			radius: 6.5,
			background: "key",
			shadow: "card",
		},
		{ clip: "1" },
	),
	fallback: look({ layout: "row", justify: "center", width: 32, height: 32, radius: 8 }),
	title: look({
		layout: "row",
		align: "center",
		width: SWITCHER.thumb.width,
		height: 41,
		inset: [0, 2, 0, 26],
		size: 14,
		weight: 500,
	}),
}

/** Whether `n` sits inside the TabSwitcher card sheet (`ts:sheet[data-style=card]`). */
export const inSwitcher = (n: Node): boolean => {
	for (let up: Node | undefined = n; up !== undefined; up = up.parent)
		if (tag(up) === "sheet" && option(up, "style") === "card") return true
	return false
}

/** Styles Tessera nodes inside the TabSwitcher (`ts:sheet[data-style=card]`). */
export function switcherStyle(n: Node, a: Attrs, { width: w, height: h }: Size): boolean {
	if (!inSwitcher(n)) return false
	const t = tag(n)
	const p = part(n)
	if (p === "backdrop" && tag(n.parent) === "sheet") {
		Object.assign(a, { absolute: "1", left: "0", top: "0", width: "100%", height: "100%" })
		delete a.fill
		return true
	}
	if (p === "panel" && tag(n.parent) === "sheet") {
		const list = n.children.find((child) => tag(child) === "list")
		const count = Math.max(1, list?.children.filter((child) => tag(child) === "item").length ?? 1)
		const width =
			2 * SWITCHER.side + count * SWITCHER.card.pitch - (SWITCHER.card.pitch - SWITCHER.card.width)
		const height = 2 * SWITCHER.top + SWITCHER.card.height
		Object.assign(a, S.panel, {
			absolute: "1",
			panel: "1",
			width: String(width),
			height: String(height),
			left: String(Math.max(0, Math.round((w - width) / 2))),
			top: String(Math.max(0, Math.round((h - height) / 2))),
		})
		return true
	}
	if (t === "list") {
		Object.assign(a, S.list)
		return true
	}
	if (p === "start" && tag(n.parent) === "list") {
		Object.assign(a, { width: "0", height: "0" })
		return true
	}
	if (t === "item") {
		Object.assign(a, { axis: "column" })
		return true
	}
	if (p === "control" && tag(n.parent) === "item") {
		for (const side of ["top", "right", "bottom", "left"]) delete a["padding-" + side]
		delete a.press
		Object.assign(a, S.card)
		if (option(n.parent, "current") !== undefined) a.fill = "#00000012|#ffffff1c"
		else delete a.fill
		return true
	}
	if (p === "thumb") {
		Object.assign(a, S.thumb)
		return true
	}
	if (n.tag === "img" && part(n.parent) === "thumb") {
		Object.assign(a, { width: "100%", height: "100%", fit: "cover", fitAt: "top" })
		return true
	}
	if (p === "fallback") {
		Object.assign(a, S.fallback)
		return true
	}
	if (n.has("favicon") && part(n.parent) === "fallback") {
		Object.assign(a, { width: "32", height: "32" })
		return true
	}
	if (p === "title" && part(n.parent) === "control") {
		Object.assign(a, S.title)
		return true
	}
	if (option(n, "ts-slot") === "trailing") {
		Object.assign(a, {
			absolute: "1",
			left: String(SWITCHER.thumb.left + 2),
			top: String(SWITCHER.thumb.top + SWITCHER.thumb.height + 12.5),
			width: "16",
			height: "16",
		})
		return true
	}
	if (n.has("favicon") && part(n.parent) === "favicon") {
		Object.assign(a, { width: "16", height: "16" })
		return true
	}
	return true
}
