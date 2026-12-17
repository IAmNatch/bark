import { spawn } from "node:child_process"
import { join } from "node:path"
import { MOD_STATE_LIMIT, ShellCommand, type ModView, type BrowserState } from "@bark/protocol"
import { tablerIcons } from "@bark/mod-ui/icons"
import { Style } from "@bark/mod-ui/style"
import { Equal, Option, Schema } from "effect"
import { nativeStyle, type ShellStyle } from "./Styles.ts"
import type { Node, Input } from "./Host.ts"
import { numberRow, WIDGET_CONTROL_ACTIONS } from "./Wire.ts"

/**
 * What a widget whose own code failed says in its box: the words the web's runtime leaves there
 * (`packages/mod-ui/src/runtime.ts`).
 */
const BROKEN = "Widget could not start. Check its code in Settings."

/** What one helper may send. Past a hard limit the widget alone is replaced by "Widget unavailable". */
export const WIDGET_LIMITS = {
	/** Elements in one tree. */
	parts: 512,
	/** Levels below the widget's own box. */
	depth: 24,
	/** UTF-16 units in one message, and waiting for the end of one. */
	line: 524288,
	/** Messages in any one second. */
	messages: 360,
	/** Characters drawn from one text run, label, value or tooltip. Longer text is cut, not refused. */
	text: 2048,
	/** Bytes queued for a helper that has stopped reading. */
	backlog: 1048576,
	/** Milliseconds a helper has to send its first tree. */
	startup: 4000,
	/** Waits before each restart of a failed helper. After the last one it stays unavailable. */
	restarts: [1000, 4000, 16000],
	/** A helper that ran this long had a healthy start, so its next failure starts the waits over. */
	healthy: 30000,
} as const

// The helper never chooses a native ID, an action, an owner, a glyph path or
// a screen position. Accept a bounded preorder tree within the assigned box.
const id = Schema.Int.check(Schema.isGreaterThan(0))
const Part = Schema.Struct({
	id,
	parent: Schema.Int,
	tag: Schema.String,
	text: Schema.optional(Schema.String),
	attrs: Schema.Record(Schema.String, Schema.String),
	events: Schema.Array(Schema.String),
})
type Part = typeof Part.Type
const decode = Schema.decodeUnknownOption(
	Schema.fromJsonString(
		Schema.Union([
			Schema.Struct({
				type: Schema.Literal("tree"),
				parts: Schema.Array(Part).check(Schema.isMaxLength(WIDGET_LIMITS.parts)),
			}),
			Schema.Struct({
				type: Schema.Literal("state"),
				value: Schema.String.check(Schema.isMaxLength(MOD_STATE_LIMIT)),
			}),
			Schema.Struct({
				type: Schema.Literal("control"),
				action: Schema.Literals(WIDGET_CONTROL_ACTIONS),
				id,
			}),
			Schema.Struct({ type: Schema.Literal("failed") }),
		]),
	),
)
const styleOf = Schema.decodeUnknownOption(Schema.fromJsonString(Style))

type Attrs = Record<string, string>
/** A native element the host adds inside a control: a label, a track, a key cap. */
interface Kid {
	readonly tag: "div" | "text" | "button"
	readonly text?: string
	readonly attrs: Attrs
	readonly kids?: ReadonlyArray<Kid>
	/** What a press on this piece raises in the mod, in place of a press on its control. */
	readonly event?: string
}
interface Look {
	readonly tag: string
	readonly attrs: Attrs
	readonly kids: ReadonlyArray<Kid>
	/** Whether text inside wraps. Buttons, badges and key caps keep one line. */
	readonly wraps: boolean
}
/** What an element hands down: CSS-inherited text properties and whether runs wrap. */
interface Scope {
	readonly attrs: Attrs
	readonly wraps: boolean
}
const inherited = ["size", "weight", "tracking", "color", "leading", "numeric", "family", "upper"]
const cut = (value: string) =>
	value.length > WIDGET_LIMITS.text ? value.slice(0, WIDGET_LIMITS.text) + "…" : value
const run = (text: string, attrs: Attrs = {}): Kid => ({ tag: "text", text: cut(text), attrs })
const box = (attrs: Attrs, kids: ReadonlyArray<Kid> = []): Kid => ({ tag: "div", attrs, kids })

// `packages/mod-ui/src/styles.ts`, part by part. Extra geometry the style language has no word
// for (minimum heights, rules, the menu's anchor) is added in `kit` below.
const kitStyles = new Map<string, ShellStyle>(
	Object.entries({
		"bk-stack": { layout: "column", gap: 7 },
		"bk-row": { layout: "row", gap: 7 },
		"bk-card": { radius: 9, background: "field", padding: 9, shadow: "field" },
		"bk-title": { font: "heading" },
		"bk-caption": { font: "caption", foreground: "muted" },
		"bk-badge": { background: "key", radius: 6, inset: [2, 6, 2, 6] },
		"bk-spacer": { expand: true },
		"bk-list": { layout: "column", gap: 2 },
		"bk-item": { layout: "row", gap: 6, inset: [6, 8, 6, 8], radius: 7 },
		// The rule over the actions takes a pixel of its own on the web, above the 10 of padding.
		"bk-actions": { layout: "row", gap: 6, justify: "end", inset: [11, 0, 0, 0], margin: [5, 0, 0, 0] },
		"bk-key": { background: "key", radius: 4, inset: [0, 5, 0, 5] },
		"bk-field": { background: "field", radius: 7, inset: [5, 9, 5, 9], shadow: "field" },
		"bk-progress": { height: 5, radius: 3, background: "line" },
		"bk-menu": { layout: "column", padding: 5, radius: 11, background: "palette" },
	}),
)
const SUMMARY_HEIGHT = 26
const inline = new Set(
	"#text span strong b em i small kbd a label output code abbr time mark u s sub sup".split(" "),
)
const headings = new Map<string, string>(
	Object.entries({
		h1: "26",
		h2: "19.5",
		h3: "15",
		h4: "13",
		h5: "11",
		h6: "9",
	}),
)

// Tessera's type scale at the compact size class, which is what a widget frame always is on the
// web: no frame Bark gives a mod is 768 units wide. Leading is a multiple of the size.
const type = (size: number, leading: number, tracking = 0, more: Attrs = {}): Attrs => ({
	size: String(size),
	leading: String(leading / size),
	tracking: String(tracking),
	...more,
})
const roles = {
	body: type(16, 24, -0.176),
	label: type(14, 20, -0.084),
	caption: type(12, 16),
	title: type(16, 24, -0.176),
	display: type(24, 32, -0.48),
	code: type(13, 20, 0, { family: "mono" }),
	overline: type(12, 16, 0.6, { upper: "1", weight: "500" }),
	kbd: type(11, 16, 0, { weight: "500" }),
	micro: type(10, 16),
}
const roleOf = new Map<string, Attrs>(Object.entries(roles))
const densities = new Map<string, number>(
	Object.entries({
		none: 0,
		tight: 2,
		snug: 6,
		compact: 8,
		cozy: 12,
		regular: 16,
		loose: 20,
		relaxed: 24,
	}),
)
// A button's sizes at the compact class: minimum height, inline padding (the recipe's own pixel of
// border included), gap, glyph, and the side and glyph of an icon-only square.
const size = (
	height: number,
	pad: number,
	gap: number,
	icon: number,
	square: number,
	squareIcon: number,
) => ({
	height,
	pad,
	gap,
	icon,
	square,
	squareIcon,
	type: icon === 14 ? roles.label : roles.body,
})
const regular = size(40, 14, 8, 20, 44, 20)
const buttonSizes = new Map<string, typeof regular>(
	Object.entries({
		large: size(40, 14, 8, 20, 48, 24),
		regular,
		small: size(36, 13, 6, 18, 40, 18),
		xsmall: size(32, 12, 6, 14, 32, 14),
		toolbar: size(40, 12, 6, 14, 40, 14),
	}),
)
// The artwork Tessera's web host draws for each icon name, so a mod's button shows the same shape here.
const icons = new Map<string, string>(Object.entries(tablerIcons))
// Status hues are fixed, as Tessera's are. Each mixes with the theme's text so it reads on both schemes.
const hues = new Map<string, string>(
	Object.entries({
		success: "#10b981",
		warning: "#f59e0b",
		danger: "#ef4444",
		info: "#0ea5e9",
	}),
)

/** Colour roles for one surface. The top bar has its own inks over a page's colour. */
const palette = (bar: boolean) => {
	const ink = (name: string) => (bar ? "bar-" : "ink-") + name
	const tone = (name: string | undefined) => {
		const hue = name === undefined ? undefined : hues.get(name)
		if (hue) return hue + "+" + ink("text") + "@0.6"
		if (name === "accent") return ink("accent")
		if (name === "muted" || name === "subtle") return ink("muted")
		return undefined
	}
	const tint = (name: string | undefined) => {
		const hue = name === undefined ? undefined : hues.get(name)
		if (hue) return hue + "@0.16"
		return name === "accent" ? ink("accent") + "@0.15" : undefined
	}
	return {
		ink,
		tone,
		tint,
		// A glyph's ink is written into its picture, so it is one colour and never a mix.
		glyph: (name: string | undefined) =>
			(name === undefined ? undefined : hues.get(name)) ??
			ink(name === "accent" ? "accent" : name === "muted" || name === "subtle" ? "muted" : "text"),
		text: ink("text"),
		muted: ink("muted"),
		accent: ink("accent"),
		line: ink("line"),
		key: ink("key"),
		// `--ts-color-fg-3`: a key cap's ink.
		faint: ink("text") + "+" + ink("palette") + "@0.72",
		// `secondary-hover`: a tenth of the ink over the key fill.
		keyHover: ink("text") + "@0.17",
		accentHover: "#000000+" + ink("accent") + "@0.1",
	}
}
type Palette = ReturnType<typeof palette>

// The helper names an icon and never its picture: the markup drawn is the bundled one of that name.
const glyph = (name: string | undefined, size: number, color: string): Kid | undefined => {
	const markup = name === undefined ? undefined : icons.get(name)
	return markup ? box({ glyph: markup, width: String(size), height: String(size), color }) : undefined
}
const pad = (out: Attrs, x: number, y = 0) => {
	out["padding-left"] = out["padding-right"] = String(x)
	if (y) out["padding-top"] = out["padding-bottom"] = String(y)
}

/** A Tessera control (`ts:*`), from its recipe in `@mapletechlabs/tessera/style/recipes`. */
function tessera(tag: string, a: Readonly<Attrs>, p: Palette, inRow: boolean): Look | undefined {
	const out: Attrs = {}
	const kids: Kid[] = []
	const on = (name: string) => a[name] === "true"
	// Drawn only from the regular size class, which no widget frame reaches.
	if (on("regularOnly")) return { tag: "div", attrs: { hidden: "1" }, kids, wraps: true }
	if (tag === "ts:stack") {
		const row = a.axis === "horizontal"
		Object.assign(out, {
			axis: row ? "row" : "column",
			gap: String(densities.get(a.density ?? "regular") ?? 16),
			align:
				a.align === "center"
					? "center"
					: a.align === "end"
						? "end"
						: a.align
							? "flex-start"
							: "stretch",
		})
		if (a.inset === "page") pad(out, 16, 16)
		if (a.inset === "bar") pad(out, 16, 12)
		if (!row) out.shrink = "1"
		return { tag: "div", attrs: out, kids, wraps: true }
	}
	if (tag === "ts:spacer") return { tag: "div", attrs: { grow: "1" }, kids, wraps: true }
	if (tag === "ts:divider") {
		const line = box({ grow: "1", height: "1", fill: p.line })
		if (!a.label) return { tag: "div", attrs: { height: "1", fill: p.line }, kids, wraps: true }
		Object.assign(out, { axis: "row", align: "center", gap: "12", label: cut(a.label) })
		kids.push(line, run(a.label, { ...roles.caption, color: p.muted }), line)
		return { tag: "div", attrs: out, kids, wraps: false }
	}
	if (tag === "ts:text") {
		Object.assign(out, roleOf.get(a.role ?? "body") ?? roles.body, { shrink: "1" })
		out.weight = on("strong") || a.role === "overline" || a.role === "kbd" ? "500" : "400"
		out.color = p.tone(a.tone) ?? (a.role === "kbd" ? p.faint : p.text)
		if (on("numeric")) out.numeric = "tabular"
		if (a.role === "kbd") {
			Object.assign(out, {
				axis: "row",
				align: "center",
				justify: "center",
				minHeight: "22",
				radius: "4",
				fill: p.ink("palette"),
				border: p.line,
			})
			pad(out, 6)
		}
		if (on("clamp")) out.lines = "3"
		return { tag: "div", attrs: out, kids, wraps: !on("truncate") && a.role !== "kbd" }
	}
	if (tag === "ts:badge") {
		const small = a.size === "small"
		const large = a.size === "large"
		const plain = a.style === "plain"
		Object.assign(out, small ? roles.micro : plain ? roles.label : roles.caption, {
			axis: "row",
			align: "center",
			gap: small || plain || (!a.style && !large) ? "4" : "6",
			weight: plain ? "400" : "500",
			numeric: "tabular",
			radius: on("pill") ? "999" : small ? "4" : "6",
			color: p.tone(a.tone) ?? p.text,
			label: cut(a.label ?? ""),
		})
		const fill = p.tint(a.tone) ?? p.key
		if (a.style === "outline" || a.style === "quietOutline") out.border = p.line
		else if (!plain) out.fill = a.style === "quiet" ? p.key : fill
		if (a.style === "quiet" || a.style === "quietOutline") out.color = p.muted
		if (plain) out.radius = "0"
		else pad(out, on("pill") ? (small ? 6 : 8) : small ? 4 : large ? 8 : 6, small ? 1 : large ? 0 : 2)
		if (large) out.minHeight = "28"
		if (on("truncate")) Object.assign(out, { maxWidth: "128", shrink: "1" })
		const quietInk = a.style === "quiet" || a.style === "quietOutline"
		const icon = glyph(a.icon, small ? 10 : large ? 16 : 12, quietInk ? p.muted : p.glyph(a.tone))
		if (icon) kids.push(icon)
		kids.push(run(a.label ?? ""))
		if (a.detail) kids.push(run(a.detail, { weight: "400", opacity: "0.8" }))
		if (a.title) out.title = cut(a.title)
		return { tag: "div", attrs: out, kids, wraps: false }
	}
	if (tag === "ts:progress") {
		const label = a.label ?? ""
		if (a.style === "spinner") {
			Object.assign(out, {
				axis: "column",
				align: "center",
				justify: "center",
				gap: "12",
				color: p.muted,
			})
			pad(out, 0, 40)
			kids.push(box({ spinner: "1", width: "14", height: "14", color: p.muted }))
			if (label)
				kids.push(run(label, { ...roles.caption, weight: "400", color: p.muted, centerText: "1" }))
			return { tag: "div", attrs: out, kids, wraps: true }
		}
		if (a.style === "inline") {
			Object.assign(out, {
				spinner: "1",
				width: "14",
				height: "14",
				color: p.accent,
				label: cut(label),
			})
			return { tag: "div", attrs: out, kids, wraps: false }
		}
		const meter = a.style === "meter"
		const value = Number(a.value ?? 0)
		const track = {
			height: meter ? "4" : "6",
			radius: "3",
			fill: p.key,
			label: cut(label),
			progress: String(Number.isFinite(value) ? Math.min(100, Math.max(0, value * 100)) : 0),
		}
		Object.assign(out, { axis: "column", gap: meter ? "0" : "8" })
		// A bar takes a row's spare width. Down a column it is already as wide as the column.
		if (meter) out.minWidth = "80"
		else Object.assign(out, inRow ? { grow: "1", shrink: "1" } : { shrink: "1" })
		if (label && !meter) kids.push(run(label, { ...roles.label, weight: "500", color: p.text }))
		kids.push(box(on("indeterminate") ? { ...track, waiting: "1" } : track))
		return { tag: "div", attrs: out, kids, wraps: false }
	}
	if (tag === "ts:toggle") {
		const checkbox = a.style === "checkbox"
		const words = box({ axis: "column", gap: "4", grow: "1", shrink: "1" }, [
			run(a.label ?? "", { ...roles.body, weight: "500", color: p.text, wrap: "1" }),
			...(a.description
				? [run(a.description, { ...roles.caption, weight: "400", color: p.muted, wrap: "1" })]
				: []),
		])
		Object.assign(out, { axis: "row", align: "flex-start", gap: checkbox ? "12" : "24" })
		if (checkbox) {
			const mark = on("indeterminate") ? "icon-minus" : on("checked") ? "icon-check" : undefined
			const tick = { width: "18", height: "18", radius: "4", align: "center", justify: "center" }
			kids.push(
				box({ height: "24", axis: "row", align: "center" }, [
					mark
						? box({ ...tick, fill: p.accent }, [
								box({ glyph: mark, width: "16", height: "16", color: p.ink("palette") }),
							])
						: box({ ...tick, border: p.text + "@0.25" }),
				]),
				words,
			)
		} else {
			kids.push(words)
			// `toggle-track` is Bark's pressed role; the thumb is 18 in a 40 by 24 track.
			Object.assign(out, {
				switch: on("checked") ? "on" : "off",
				switchSize: "40 24 3",
				switchTrack: p.ink("pressed"),
				switchEdge: p.line,
			})
		}
		return { tag: "button", attrs: out, kids, wraps: true }
	}
	if (tag === "ts:button") {
		const variant = a.variant ?? "primary"
		const size = buttonSizes.get(a.size ?? "") ?? regular
		const selected = on("selected")
		Object.assign(out, size.type, {
			axis: "row",
			align: "center",
			justify: "center",
			gap: String(a.size === "toolbar" && variant === "ghost" ? 4 : size.gap),
			minHeight: String(size.height),
			radius: on("circle") ? "999" : "8",
			weight: "500",
			color: p.text,
		})
		pad(out, size.pad)
		let iconInk = p.muted
		const solid = (fill: string, ink: string, hover: string) => {
			Object.assign(out, { fill, color: ink, hover, press: hover })
			iconInk = ink
		}
		const quiet = () => Object.assign(out, { hover: p.key, press: p.key })
		if (variant === "primary") solid(p.accent, p.ink("palette"), p.accentHover)
		else if (variant === "danger") solid("#dc2626", "#ffffff", "#000000+#dc2626@0.1")
		else if (variant === "warning") solid("#fbbf24", "#451a03", "#000000+#fbbf24@0.1")
		else if (variant === "secondary")
			Object.assign(out, { fill: p.key, hover: p.keyHover, press: p.keyHover })
		else if (variant === "tag") {
			Object.assign(out, roles.caption, { fill: p.key, press: p.keyHover })
			Object.assign(out, { weight: "400", minHeight: "20", gap: "4", radius: "4" })
			Object.assign(out, { "padding-left": "7", "padding-right": "5" })
		} else if (variant === "filter") {
			Object.assign(out, roles.label, { fill: p.key + "@0.5", border: p.line, weight: "400", gap: "4" })
			Object.assign(out, { press: p.key, "padding-left": "11", "padding-right": "1" })
		} else if (variant === "outline" || variant === "dashed") {
			out.border = p.line
			quiet()
			if (variant === "dashed") out.color = p.faint
		} else if (variant === "chip") {
			Object.assign(out, roles.label, {
				color: p.muted,
				border: p.line,
				radius: "999",
				minHeight: "32",
			})
			out.gap = "6"
			pad(out, 15)
			if (selected)
				Object.assign(out, { fill: p.accent + "@0.08", border: p.accent + "@0.5", color: p.text })
			else quiet()
		} else if (variant === "quiet") {
			Object.assign(out, roles.caption, { color: p.muted, weight: "600", minHeight: "0", gap: "6" })
			pad(out, 0)
		} else quiet()
		if (variant === "ghost" && on("toggle") && selected) {
			out.fill = p.key
			iconInk = p.text
		}
		if (variant === "ghost" && on("destructive")) {
			const danger = p.tone("danger") ?? p.text
			Object.assign(out, { color: danger, hover: "#ef4444@0.12", press: "#ef4444@0.12" })
			iconInk = p.glyph("danger")
			if (selected) out.fill = "#ef4444@0.12"
		}
		const loading = on("loading")
		const label = a.label ?? ""
		const icon = glyph(a.icon, variant === "quiet" ? 16 : size.icon, iconInk)
		// A square needs its glyph. A name with no artwork leaves the label to keep the button readable.
		const bare = (on("iconOnly") || on("compactIconOnly")) && icon !== undefined
		const spinner = box({ spinner: "1", width: "14", height: "14", color: out.color ?? p.text })
		if (bare) {
			Object.assign(out, { width: String(size.square), height: String(size.square) })
			pad(out, 0)
			kids.push(loading ? spinner : (glyph(a.icon, size.squareIcon, iconInk) ?? icon))
		} else {
			// With no icon to stand in for, the spinner sits over the label, which keeps its room.
			const over = loading && icon === undefined
			const faded: Attrs = over ? { opacity: "0" } : {}
			if (over)
				kids.push(
					box({ pin: numberRow("pin", [0, 0, 0, 0]), align: "center", justify: "center" }, [
						spinner,
					]),
				)
			else if (loading) kids.push(spinner)
			else if (icon) kids.push(icon)
			if (a.detail && label) kids.push(run(a.detail, { color: p.muted, ...faded }))
			if (label) kids.push(run(label, variant === "filter" ? { ...faded, weight: "500" } : faded))
			const trailing = glyph(a.trailingIcon, a.size === "toolbar" ? 14 : 12, p.muted)
			if (trailing) kids.push(trailing)
			// The mark is pressed on its own; Delete and Backspace on the button do the same.
			const mark = variant === "tag" ? "10" : "16"
			if (on("removable"))
				kids.push({
					tag: "button",
					event: "remove",
					attrs: { width: mark, height: mark, label: "Remove", widgetButton: "1", events: "click" },
					kids: [box({ glyph: "icon-close", width: mark, height: mark, color: p.muted })],
				})
		}
		if (loading) out.opacity = "0.7"
		out.label = cut(a.detail && label ? a.detail + " " + label : label)
		return { tag: "button", attrs: out, kids, wraps: false }
	}
	return undefined
}

/** A Bark kit part or a plain HTML element, from `packages/mod-ui/src/styles.ts`. */
function kit(
	p: Part,
	palette: Palette,
	bar: boolean,
	inside: ReadonlySet<string>,
	flows: boolean,
	inRow: boolean,
): Look {
	const { attrs: a, tag } = p
	const names = (a.class ?? "").split(" ")
	const has = (name: string) => names.includes(name)
	const button = tag === "button" || tag === "summary"
	const style: { -readonly [K in keyof ShellStyle]: ShellStyle[K] } = {}
	for (const name of names) Object.assign(style, kitStyles.get(name))
	const custom =
		a["bark-style"] !== undefined && a["bark-style"].length <= 1024 ? styleOf(a["bark-style"]) : undefined
	const own =
		custom &&
		Option.isSome(custom) &&
		Object.values(custom.value).every((v) => typeof v !== "number" || v <= 2048)
			? custom.value
			: undefined
	const out: Attrs = {}
	const menuItem = tag === "button" && inside.has("bk-menu")
	if (button) {
		// `.bk-button`, which every button in a widget starts from.
		Object.assign(out, { axis: "row", align: "center", justify: "center" })
		if (menuItem) {
			// `.bk-menu button`: a plain row in the body font.
			Object.assign(out, { justify: "start", radius: "6", hover: palette.ink("hover") })
			pad(out, 9, 7)
		} else if (tag === "summary") {
			Object.assign(out, {
				gap: "6",
				radius: "7",
				height: String(SUMMARY_HEIGHT),
				size: "12",
				weight: "550",
			})
			Object.assign(out, { hover: palette.ink("hover"), tracking: "0" })
			pad(out, 8)
		} else if (has("bk-compact")) {
			Object.assign(out, { height: "28", grow: "1", gap: "6", radius: "7", size: "12", weight: "600" })
			Object.assign(out, { numeric: "tabular", tracking: "0", hover: palette.ink("hover") })
			pad(out, 3)
		} else if (has("bk-switch")) {
			// `justify-content: space-between`: the track keeps its size at the trailing edge.
			Object.assign(out, { gap: "8", minHeight: "26", justify: "between" })
			Object.assign(out, {
				switch: a["aria-checked"] === "true" ? "on" : "off",
				switchSize: "30 18 2",
				switchTrack: palette.line,
			})
		} else {
			Object.assign(out, { minHeight: "28", radius: "7", size: "12", weight: "550", tracking: "0" })
			pad(out, 9, 5)
			if (has("bk-primary")) {
				const text = palette.ink("text")
				const mix = (share: number) => text + "+" + palette.ink("palette") + "@" + share
				Object.assign(out, {
					fill: text,
					color: palette.ink("palette"),
					hover: mix(0.86),
					press: mix(0.74),
				})
			} else
				Object.assign(out, {
					fill: palette.key,
					hover: palette.ink("hover"),
					press: palette.ink("pressed"),
				})
		}
	}
	Object.assign(out, nativeStyle({ ...style, ...own }, bar))
	// A fill of the mod's own is an inline style on the web, which no `:hover` rule repaints.
	if (own?.background) {
		delete out.hover
		delete out.press
	}
	if (tag === "strong" || tag === "b") out.weight ??= "700"
	if (tag === "code" || tag === "pre" || tag === "samp" || (tag === "kbd" && !has("bk-key")))
		out.family = "mono"
	const heading = headings.get(tag)
	if (heading) Object.assign(out, { size: out.size ?? heading, weight: out.weight ?? "700" })
	if (has("bk-badge") && !own?.font) Object.assign(out, { size: "11", weight: "600", numeric: "tabular" })
	if (has("bk-key")) {
		if (!own?.font) Object.assign(out, { size: "11", weight: "500", leading: "1.5", tracking: "0" })
		// `.bk-button .bk-key`: set off from the label, in a wash of the button's own ink.
		if (inside.has("bk-button")) {
			out["margin-left"] = "7"
			if (!own?.background)
				out.fill = (inside.has("bk-primary") ? palette.ink("palette") : palette.text) + "@0.15"
		}
	}
	if (has("bk-actions")) out.ruleTop = palette.line
	if (has("bk-field")) Object.assign(out, { minHeight: "28", justify: "center" })
	if (tag === "hr") {
		Object.assign(out, { height: "1", fill: palette.line })
		out["margin-top"] = out["margin-bottom"] = "2"
	}
	if (tag === "input" || tag === "textarea") {
		out.widgetField = "1"
		// `.bk-field { width: 100% }`: all of a row's spare width.
		if (inRow) out.grow = "1"
		out.value = cut(a.value ?? "")
		out.placeholder = cut(a.placeholder ?? "")
		out.label = cut(a["aria-label"] ?? a.placeholder ?? "")
		if (a.type === "password") out.type = "password"
	}
	if (has("bk-progress")) {
		out.label = cut(a["aria-label"] ?? "")
		const value = Number(a["aria-valuenow"] ?? 0)
		out.progress = String(Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0)
	}
	// The host draws the track of a kit switch, so its placeholder element takes no room.
	if (has("bk-track")) out.hidden = "1"
	if (has("bk-switch") && !has("bk-track")) out.label = cut(a["aria-label"] ?? "")
	// Inline content runs along the line. A block of only inline children is one line too.
	if (!out.axis && (inline.has(tag) || flows)) Object.assign(out, { axis: "row", align: "center" })
	if (inline.has(tag) && !out.grow) out.shrink = "1"
	const oneLine = button || has("bk-badge") || has("bk-key") || tag === "kbd"
	return {
		tag: button ? "button" : tag === "input" || tag === "textarea" ? tag : "div",
		attrs: out,
		kids: [],
		wraps: !oneLine,
	}
}

const events = ["click", "pointerenter", "pointerleave", "input", "blur", "keydown", "change"]

/** One element of a mod's tree as native attributes. `inside` holds the classes of its ancestors. */
function appearance(p: Part, scope: Scope, bar: boolean, inside: ReadonlySet<string>, flows: boolean): Look {
	const { attrs: a, tag } = p
	const colors = palette(bar)
	if (tag === "#text") {
		const attrs: Attrs = {}
		for (const name of inherited) if (scope.attrs[name]) attrs[name] = scope.attrs[name]
		if (scope.wraps) Object.assign(attrs, { wrap: "1", anywhere: "1" })
		return { tag: "text", attrs, kids: [], wraps: scope.wraps }
	}
	const inRow = scope.attrs.axis === "row"
	const look = tessera(tag, a, colors, inRow) ?? kit(p, colors, bar, inside, flows, inRow)
	const out = look.attrs
	const pressable = look.tag === "button"
	for (const name of inherited)
		if (out[name] === undefined && scope.attrs[name]) out[name] = scope.attrs[name]
	if (a.disabled !== undefined) {
		Object.assign(out, { disabled: "1", opacity: tag.startsWith("ts:") ? "0.5" : "0.48" })
		delete out.hover
		delete out.press
	} else if (a.loading === "true") {
		// A loading button keeps its look and its place in the tab order, and swallows presses.
		delete out.hover
		delete out.press
	}
	if (a.title && !out.title) out.title = cut(a.title)
	if (pressable) out.widgetButton = "1"
	out.events = p.events.filter((e) => events.includes(e)).join(" ")
	if (p.events.includes("press")) out.events += " click"
	if (a.removable === "true") out.events += " keydown"
	return { ...look, attrs: out }
}

/** The margin a widget's own document has on the web (`body` in `styles.ts`), by surface. */
const frame = (surface: string): Attrs => {
	const fill = { axis: "column", grow: "1" }
	const inset = (top: number, sides: number, bottom: number) => ({
		...fill,
		"padding-top": String(top),
		"padding-right": String(sides),
		"padding-bottom": String(bottom),
		"padding-left": String(sides),
	})
	if (surface === "command" || surface === "window") return inset(14, 16, 14)
	return surface === "toolbar" || surface === "littleArc" ? fill : inset(4, 6, 6)
}

/** The isolated process behind one widget. A test drives the same session with a scripted one. */
export interface Helper {
	/** False when the helper has stopped reading and the line was not sent. */
	readonly write: (line: string) => boolean
	readonly kill: () => void
}
export type Launch = (on: { line: (line: string) => void; gone: () => void }) => Helper

/** One JavaScriptCore process running the mod runtime in `dir`. */
export const helperProcess =
	(dir: string): Launch =>
	({ line, gone }) => {
		const child = spawn(
			join(dir, process.platform === "win32" ? "widget.exe" : "widget"),
			[join(dir, "widget.js")],
			{
				windowsHide: true,
				stdio: ["pipe", "pipe", "ignore"],
				env: {},
			},
		)
		child.on("error", gone)
		child.stdin.on("error", gone)
		child.on("exit", gone)
		// Split by hand: a line reader would buffer a message that never ends.
		let rest = ""
		child.stdout.setEncoding("utf8")
		child.stdout.on("data", (chunk: string) => {
			rest += chunk
			for (let end = rest.indexOf("\n"); end >= 0; end = rest.indexOf("\n")) {
				line(rest.slice(0, end))
				rest = rest.slice(end + 1)
			}
			if (rest.length > WIDGET_LIMITS.line) {
				rest = ""
				gone()
			}
		})
		return {
			write: (text) => {
				if (child.stdin.writableLength > WIDGET_LIMITS.backlog || !child.stdin.writable) return false
				child.stdin.write(text + "\n")
				return true
			},
			kill: () => {
				child.stdin.destroy()
				child.stdout.destroy()
				child.kill("SIGKILL")
			},
		}
	}

export interface WidgetNode {
	attrs: Record<string, string>
	input: (event: typeof Input.Type) => boolean
}
export interface WidgetHooks {
	create: (tag: string) => Node
	remove: (node: Node) => void
	mark: (node: Node) => void
	commit: () => void
	control?: (action: "focus" | "blur" | "select" | "scroll", id: string) => void
	send: (command: ShellCommand) => void
}
export function attachWidget(from: string | Launch, owner: Node, browser: BrowserState, hooks: WidgetHooks) {
	const profile = browser.activeProfileId
	const key = owner.attrs.get("data-mod")
	const surface = owner.attrs.get("data-surface")
	const command = owner.attrs.get("data-command") ?? ""
	const mod = browser.mods.find((m) => m.manifest.id === key)
	if (!mod?.enabled || !surface || profile !== owner.attrs.get("data-profile")) return
	const { manifest, instance } = mod
	const source = manifest.ui?.source ?? manifest.sidebar?.widget?.source
	if (!source) return
	const launch = typeof from === "string" ? helperProcess(from) : from
	const bar = () => owner.style?.bar ?? false
	const room = Number(owner.attrs.get("data-height"))
	// Native elements by the part or the host-made piece they draw: "7", "7/0", "7/0/1".
	const nodes = new Map<string, Node>()
	/** The names the draw in progress has placed. The rest are removed when it ends. */
	const used = new Set<string>()
	let parts: ReadonlyArray<Part> = []
	let helper: Helper | undefined
	let closed = false
	let expanded = false
	let latest: ModView = mod
	let sent: ModView | undefined
	let index = 0
	let pending: string | undefined
	let timer: ReturnType<typeof setTimeout> | undefined
	let startup: ReturnType<typeof setTimeout> | undefined
	let retry: ReturnType<typeof setTimeout> | undefined
	let failures = 0
	let started = 0
	let epoch = 0
	let messages = 0
	const flush = () => {
		if (instance && pending !== undefined)
			hooks.send(
				ShellCommand.cases.SetModState.make({ profile, id: manifest.id, instance, value: pending }),
			)
		pending = undefined
	}
	const send = <T>(value: T) => {
		if (helper && !helper.write(JSON.stringify(value))) fail()
	}
	function dispatch(p: Part, event: typeof Input.Type, raises?: string) {
		if (closed || !helper) return false
		if (p.attrs.disabled !== undefined || p.attrs.loading === "true") return false
		if (event.kind === "click" && p.tag === "summary") {
			toggleActions()
			return true
		}
		const removes =
			p.attrs.removable === "true" &&
			event.kind === "keydown" &&
			(event.value === "Delete" || event.value === "Backspace")
		const kind = removes
			? "remove"
			: event.kind !== "click"
				? event.kind
				: (raises ?? (p.events.includes("change") ? "change" : "click"))
		send({ _tag: "event", id: p.id, kind, value: event.value })
		if (event.kind === "click" && expanded) toggleActions()
		return true
	}
	const menu = () => parts.find((p) => p.attrs.class === "bk-menu")
	function buttons() {
		const parent = menu()?.id
		return parts.filter(
			(p) => p.parent === parent && p.tag === "button" && p.attrs.disabled === undefined,
		)
	}
	function focus(p?: Part) {
		const node = p && nodes.get(String(p.id))
		if (node) hooks.control?.("focus", String(node.id))
	}
	function toggleActions() {
		expanded = !expanded
		index = 0
		draw()
		focus(expanded ? buttons()[0] : parts.find((p) => p.tag === "summary"))
	}
	const base = (): Scope => ({
		attrs: { size: "13", weight: "400", leading: "1.35", tracking: "0", color: palette(bar()).text },
		wraps: true,
	})
	function place(
		name: string,
		tag: string,
		attrs: Attrs,
		parent: Node,
		text?: string,
		part?: Part,
		raises?: string,
	) {
		let node = nodes.get(name)
		if (node && node.tag !== tag) {
			hooks.remove(node)
			node = undefined
		}
		const drawn = node ?? hooks.create(tag)
		drawn.parent = parent
		drawn.children = []
		drawn.text = text
		// A press can arrive after the tree that drew its target was replaced: it reaches nothing.
		const input = (event: typeof Input.Type) =>
			part !== undefined && nodes.get(name) === drawn && dispatch(part, event, raises)
		drawn.widget = { attrs, input }
		nodes.set(name, drawn)
		used.add(name)
		parent.children.push(drawn)
		hooks.mark(drawn)
		return drawn
	}
	function pieces(name: string, kids: ReadonlyArray<Kid>, parent: Node, scope: Attrs, part?: Part) {
		for (const [i, kid] of kids.entries()) {
			const attrs = { ...kid.attrs }
			for (const prop of inherited)
				if (attrs[prop] === undefined && scope[prop]) attrs[prop] = scope[prop]
			const node = place(name + "/" + i, kid.tag, attrs, parent, kid.text, part, kid.event)
			if (kid.kids) pieces(name + "/" + i, kid.kids, node, attrs, part)
		}
	}
	// Rebuild from the last tree. Native IDs are kept per part, so a press already on its
	// way still reaches the control it was aimed at, and never one that replaced it.
	function draw(message?: string) {
		used.clear()
		for (const n of nodes.values()) n.children = []
		owner.children = []
		hooks.mark(owner)
		const root = place("root", "div", frame(surface ?? ""), owner)
		const start = base()
		if (message !== undefined) {
			// The web's words stand as the web sets them, in the widget's own text. The host's are a note.
			const look: Attrs =
				message === BROKEN ? { wrap: "1" } : { size: "12", color: palette(bar()).muted }
			place("notice", "text", { ...start.attrs, ...look, title: message }, root, message)
		}
		const scopes = new Map<number, Scope>()
		const classes = new Map<number, ReadonlySet<string>>([[0, new Set()]])
		const children = new Map<number, Part[]>()
		for (const p of parts) children.set(p.parent, [...(children.get(p.parent) ?? []), p])
		for (const p of message === undefined ? parts : []) {
			const parent = nodes.get(String(p.parent)) ?? root
			const scope = scopes.get(p.parent) ?? start
			const inside = classes.get(p.parent) ?? new Set<string>()
			const below = children.get(p.id) ?? []
			const flows = below.length > 1 && below.every((c) => inline.has(c.tag))
			const look = appearance(p, scope, bar(), inside, flows)
			const { attrs } = look
			if (p.attrs.class === "bk-menu") {
				// `.bk-menu`: above its trigger, flush with its trailing edge, scrolling when tall.
				Object.assign(attrs, {
					actions: "1",
					pin: numberRow("pin", [null, null, 0, SUMMARY_HEIGHT + 6]),
					width: "205",
					border: palette(bar()).line,
					lift: "1",
					scroll: "1",
					maxHeight: String(Math.max(60, (Number.isFinite(room) ? room : 420) - 60)),
				})
				if (!expanded) attrs.hidden = "1"
			}
			const node = place(
				String(p.id),
				look.tag,
				attrs,
				parent,
				p.text === undefined ? undefined : cut(p.text),
				p,
			)
			if (look.tag === "button")
				attrs.label ??= cut(
					p.attrs["aria-label"] ?? p.attrs.label ?? below.map((c) => c.text ?? "").join(""),
				)
			const names = new Set(inside)
			for (const name of (p.attrs.class ?? "").split(" ")) names.add(name)
			classes.set(p.id, names)
			scopes.set(p.id, { attrs, wraps: look.wraps })
			pieces(String(p.id), look.kids, node, attrs, p)
		}
		for (const [name, node] of nodes)
			if (!used.has(name)) {
				hooks.remove(node)
				nodes.delete(name)
			}
		hooks.commit()
	}
	function show(next: ReadonlyArray<Part>) {
		const depth = new Map([[0, 0]])
		for (const part of next) {
			const level = depth.get(part.parent)
			if (level === undefined || level >= WIDGET_LIMITS.depth || depth.has(part.id)) return fail()
			depth.set(part.id, level + 1)
		}
		clearTimeout(startup)
		parts = next
		if (!menu()) expanded = false
		draw()
	}
	function stop() {
		clearTimeout(startup)
		clearTimeout(timer)
		timer = undefined
		flush()
		const running = helper
		helper = undefined
		running?.kill()
	}
	function close() {
		if (closed) return
		closed = true
		clearTimeout(retry)
		stop()
	}
	// One widget's fault: end its helper, say so in its own box and try again a few times. `broken` is
	// its own code throwing, which the web's runtime reports too. The rest are limits only this host has.
	function fail(broken = false) {
		if (closed || !helper) return
		if (performance.now() - started > WIDGET_LIMITS.healthy) failures = 0
		stop()
		parts = []
		expanded = false
		draw(broken ? BROKEN : "Widget unavailable")
		const wait = WIDGET_LIMITS.restarts[failures++]
		if (wait !== undefined) retry = setTimeout(start, wait)
	}
	function receive(from: Helper, line: string) {
		if (closed || helper !== from) return
		const now = performance.now()
		if (now - epoch > 1000) {
			epoch = now
			messages = 0
		}
		if (++messages > WIDGET_LIMITS.messages || line.length > WIDGET_LIMITS.line) return fail()
		const message = decode(line)
		if (Option.isNone(message)) return fail()
		const payload = message.value
		if (payload.type === "failed") return fail(true)
		if (payload.type === "tree") return show(payload.parts)
		if (payload.type === "control") {
			const target = nodes.get(String(payload.id))
			if (target) hooks.control?.(payload.action, String(target.id))
			return
		}
		if (!instance || !payload.value) return
		pending = payload.value
		if (!timer) {
			flush()
			timer = setTimeout(() => {
				timer = undefined
				flush()
			}, 50)
		}
	}
	function start() {
		if (closed) return
		started = epoch = performance.now()
		messages = 0
		sent = undefined
		// A stale helper's last lines and exit must never end its replacement.
		const running: Helper = launch({
			line: (line) => receive(running, line),
			// An error nothing in the widget caught ends its helper.
			gone: () => {
				if (helper === running) fail(true)
			},
		})
		helper = running
		startup = setTimeout(fail, WIDGET_LIMITS.startup)
		update(latest)
	}
	function update(next: ModView) {
		latest = next
		if (!helper) return
		const data = { rows: next.rows, status: next.status, shared: next.shared ?? null }
		if (
			sent &&
			sent.shared === next.shared &&
			sent.status === next.status &&
			Equal.equals(sent.rows, next.rows)
		)
			return
		const first = sent === undefined
		sent = next
		send(first ? { _tag: "start", route: { surface, command }, source, data } : { _tag: "update", data })
	}
	start()
	return {
		close,
		update,
		instance,

		profile,
		keyboard(value: string) {
			if (surface !== "command" && surface !== "window") return false
			if (value === "ModActions" && parts.some((p) => p.tag === "summary")) {
				toggleActions()
				return true
			}
			if (expanded && value !== "Escape") {
				const choices = buttons()
				if (!choices.length) return true
				if (value === "ArrowDown" || value === "ArrowUp") {
					index = (index + (value === "ArrowUp" ? -1 : 1) + choices.length) % choices.length
					focus(choices[index])
					return true
				}
				const action = choices[index]
				return (
					value === "Enter" &&
					action !== undefined &&
					dispatch(action, { kind: "click", id: action.id })
				)
			}
			if (value === "Escape") {
				if (expanded) toggleActions()
				else if (surface === "command") hooks.send(ShellCommand.cases.BackModCommand.make({}))
				else return false
				return true
			}
			const primary = parts.find(
				(p) => p.attrs["data-bk-primary"] !== undefined && p.attrs.disabled === undefined,
			)
			return (
				value === "Enter" &&
				primary !== undefined &&
				dispatch(primary, { kind: "click", id: primary.id })
			)
		},
	}
}
