import { backdropOf, type BrowserState } from "@bark/protocol"
import { INTRO_BEATS } from "../introBeats.ts"
import type { Node } from "./Host.ts"
import { nativeStyle, backdropPaint, type ShellStyle } from "./Styles.ts"

const beats = Object.fromEntries(Object.entries(INTRO_BEATS).map(([k, v]) => [k, String(v)]))
const rows = new Map<string, ShellStyle>(
	Object.entries({
		"ob-step": { gap: 12, align: "center" },
		"ob-parts": { gap: 6 },
		"ob-part": {
			layout: "row",
			align: "center",
			radius: 14,
			padding: 12,
			gap: 12,
			hover: "hover",
			press: "pressed",
		},
		"ob-part-swatch": { width: 32, height: 32, radius: 9, align: "center", justify: "center" },
		"ob-part-text": { expand: true, gap: 3 },
		"ob-tick": { width: 22, height: 22, radius: 11, align: "center", justify: "center" },
		"ob-note": { layout: "row", gap: 8, align: "center", inset: [0, 6, 0, 6] },
		"ob-progress": { gap: 12 },
		"ob-footer": { layout: "row", align: "center", justify: "center", gap: 8, margin: [8, 0, 8, 0] },
		"ob-button": {
			layout: "row",
			height: 42,
			align: "center",
			justify: "center",
			gap: 9,
			inset: [0, 20, 0, 20],
			radius: 13,
		},
		"ob-link": { height: 22, justify: "center" },
		"ob-window": { width: 238, height: 134, radius: 12, shadow: true },
		"ob-swatches": { layout: "row", justify: "center", gap: 9 },
		"ob-swatch": { width: 32, height: 32, radius: 16 },
		"ob-bone": { height: 54, radius: 12, background: "field" },
		"ob-bar": { height: 5, radius: 3, background: "line" },
		"ob-dots": { layout: "row", gap: 6, align: "center" },
		"ob-dot": { width: 6, height: 6, radius: 3 },
		"ob-dot-here": { width: 16, height: 6, radius: 3 },
	} satisfies Record<string, ShellStyle>),
)
const numeric = (n: number) => String(Math.round(n))

// These nodes share their semantics and handlers with the normal onboarding program.
// Rune animates the cover and the keyed step. No frame updates cross the JS bridge.
export function welcomeStyle(
	n: Node,
	a: Record<string, string>,
	w: number,
	h: number,
	state: BrowserState | null,
) {
	const parent = n.parent
	const has = (name: string) => n.has(name)
	if (has("intro")) {
		// The intro may still be mounted during its exit. A replacement overlay
		// owns the entire surface, including its pointer targets.
		const phase = n.attrs.get("data-phase")
		if (
			(state?.overlay && state.overlay._tag !== "Intro") ||
			(phase === "Opening" && n.item?.attrs.hidden)
		)
			a.hidden = "1"
		Object.assign(a, beats, {
			phase,
			width: numeric(w),
			height: numeric(h),
			lift: numeric(Math.min(196, h / 2 - 64)),
		})
		return true
	}
	const kind = n.style?.classes.find((c) => c === "ob" || c.startsWith("ob-"))
	if (!kind && !parent?.item?.attrs.welcome) return false
	a.welcome = "1"
	const dark = parent?.has("dark") || parent?.item?.attrs.welcome === "dark"
	if (dark) a.welcome = "dark"
	const ink = dark ? "#fbf7f2" : "#1c1c1e",
		muted = dark ? "#fbf7f2ce" : "#1c1c1ec7"
	const content = Math.max(1, Math.min(w - 48, 480))
	const compact = h < 700
	const top = Math.max(98, h / 2 - (compact ? 158 : 138))
	const style = (s: ShellStyle) => Object.assign(a, nativeStyle(s, false))
	const place = (x: number, y: number) =>
		Object.assign(a, { absolute: "1", left: numeric(x), top: numeric(y) })
	const text = (size: number, weight: number, color = ink) =>
		Object.assign(a, { size: String(size), weight: String(weight), color })
	const recipe = kind && rows.get(kind)
	if (recipe) style(recipe)
	if (parent?.has("ob-step")) {
		a.rise = String(Math.min(4, parent.children.indexOf(n)))
	}
	if (kind === "ob-step" && parent?.has("ob-welcome")) a.welcomeDelay = "1"
	if (kind === "ob-step") {
		const gap = compact ? 8 : 12
		const footer = 42 + (compact ? 8 : 16)
		a.gap = String(gap)
		a.bodyHeight = numeric(Math.max(60, h - top - 48 - gap - footer))
	}
	if (compact && kind === "ob-footer") style({ margin: [4, 0, 4, 0] })
	if (compact && kind === "ob-part") style({ inset: [6, 12, 6, 12] })
	if (kind === "ob-layer") {
		place(0, 0)
		a.width = a.height = "100%"
	}
	if (kind === "ob") {
		place((w - content) / 2, top)
		a.width = numeric(content)
	}
	if (
		kind === "ob-step" ||
		kind === "ob-parts" ||
		kind === "ob-note" ||
		kind === "ob-footer" ||
		kind === "ob-progress" ||
		kind === "ob-bar"
	)
		a.width = numeric(content)
	if (kind === "ob-title") {
		text(30, 700)
		a.tracking = "-0.6"
	}
	if (kind === "ob-detail" || kind === "ob-problems") {
		text(15, 450, muted)
		a.width = numeric(content - 24)
		a.centerText = "1"
	}
	if (kind === "ob-part") {
		const checked = n.attrs.get("aria-pressed") === "true" || n.attrs.get("aria-checked") === "true"
		a.fill = dark ? "#ffffff1c" : "#ffffffb5"
		a.width = numeric(content)
		a.checked = checked ? "1" : "0"
		a.label = n.children.find((c) => c.has("ob-part-text"))?.children[0]?.label() ?? n.label()
	}
	if (kind === "ob-part-title") text(14, 650)
	if (kind === "ob-part-meta") text(12, 450, muted)
	if (kind === "ob-part-swatch") {
		a.fill = dark ? "#ffffff22" : "#1c1c1e14"
		a.color = ink
	}
	if (kind === "ob-tick") {
		const on = parent?.item?.attrs.checked === "1"
		a.fill = on ? ink : dark ? "#ffffff22" : "#1c1c1e13"
		a.color = on ? (dark ? "#161413" : "#ffffff") : "#00000000"
	}
	if (kind === "ob-note" || kind === "ob-aside" || kind === "ob-skipped") text(12, 450, muted)
	if (parent?.has("ob-note") && n.tag === "span" && !has("icon")) {
		a.grow = "1"
		a.gap = "3"
		text(12, 450, muted)
	}
	if (kind === "ob-link") {
		text(12, 650)
		a.hover = "ink-hover"
	}
	if (kind === "ob-theme-name") text(14, 600)
	if (kind === "ob-button") {
		const primary = has("primary")
		a.fill = primary ? ink : dark ? "#ffffff20" : "#ffffff80"
		a.hover = primary ? (dark ? "#e8e4de" : "#363638") : "ink-hover"
		a.press = primary ? (dark ? "#dad8d4" : "#444444") : "ink-pressed"
		a.label = n.children[0]?.label() ?? n.label()
		text(14, 600, primary ? (dark ? "#161413" : "#ffffff") : ink)
		if (n.attrs.get("aria-disabled") === "true") {
			a.disabled = "1"
			a.opacity = "0.5"
		}
	}
	if (kind === "ob-dots") {
		const count = n.children.length - 1
		place((w - count * 12 - 4) / 2, h - 36)
		a.index = n.attrs.get("data-index") ?? "0"
	}
	if (kind === "ob-dot") {
		a.fill = muted
		a.opacity = "0.3"
		if (has("after"))
			a["margin-left"] = parent?.children[parent.children.indexOf(n) - 1]?.has("after") ? "0" : "10"
	}
	if (kind === "ob-dot-here") {
		place(0, 0)
		a.fill = ink
		a.stepOffset = String(Number(parent?.item?.attrs.index) * 12)
	}
	if (kind === "ob-window" || kind === "ob-swatch") {
		const theme = state?.themes.find((t) => t.id === (n.attrs.get("data-theme") ?? state.themeId))
		if (state && theme) Object.assign(a, backdropPaint(backdropOf(theme, state.appearance)))
		if (n.attrs.get("aria-pressed") === "true") a.selected = ink
	}
	if (kind === "ob-swatches" && n.children.length * 41 > content) {
		const count = n.children.length
		const columns = Math.ceil(count / Math.ceil(count / Math.max(1, Math.floor((content + 9) / 41))))
		a.columns = String(columns)
		a.width = String(columns * 41 - 9)
	}
	if (has("ob-bar-fill")) {
		a.progress = String(Number(n.attrs.get("data-fraction") ?? 0) * 100)
		a.width = "100%"
		a.height = "5"
	}
	if (kind === "ob-tiles") style({ layout: "row", align: "center", gap: 3 })
	if (kind === "ob-tile" || kind === "ob-more") {
		style({ height: 22, width: 22, align: "center", justify: "center", radius: 6, background: "key" })
		text(10, 600)
	}
	if (parent?.has("ob-tile") && n.tag === "img") {
		a.monogram = n.parent?.attrs.get("data-initial") ?? "•"
		a.width = a.height = "16"
	}
	if (kind === "ob-tile-letter") text(12, 600)
	if (has("ob-part-usage")) a.switch = a.checked === "1" ? "on" : "off"
	if (kind === "ob-tick" && parent?.has("ob-part-usage")) a.hidden = "1"

	if (!kind && parent?.item) {
		for (const prop of ["color", "size", "weight", "tracking", "centerText"]) {
			const v = parent.item.attrs[prop]
			if (v) a[prop] = v
		}
	}
	if (
		n.tag === "text" &&
		(parent?.has("ob-part-meta") ||
			parent?.has("ob-note") ||
			parent?.has("ob-detail") ||
			parent?.parent?.has("ob-note") ||
			parent?.has("ob-problems"))
	) {
		a.wrap = "1"
		a.width = "100%"
	}
	return true
}
