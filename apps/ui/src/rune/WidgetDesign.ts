/**
 * Bark's Widget Design System: extends Hazel's canonical `hazelTokens` with Bark's live
 * `hostColor` channels (`ink-*`, `bar-*`) and scoped themes (`widget`, `widgetBar`) so mod
 * widgets resolve directly from `hazelStyles` in symbolic mode with O(1) theme dragging.
 */
import { hazelStyles, hazelTokens } from "@mapletechlabs/tessera/ui/hazel"
import {
	alpha,
	createEngine,
	createStyles,
	createTheme,
	mix,
	variants,
	type ResolveContext,
	type Style,
} from "@mapletechlabs/tessera/style"
import { bindBarkRune, derivedRunePalette, serializeBarkRuneColor } from "./BarkDesign.ts"

export const barkWidgetTokens = hazelTokens
	.extend(() => ({
		hostColor: {
			"ink-text": { light: "#18181b", dark: "#fafafa", cssVar: "--text" },
			"ink-muted": { light: "#52525b", dark: "#a1a1aa", cssVar: "--muted" },
			"ink-accent": { light: "#c2542d", dark: "#c2542d", cssVar: "--accent" },
			"ink-palette": { light: "#f6f4f0", dark: "#1e1d1c", cssVar: "--palette" },
			"ink-key": { light: "#00000012", dark: "#ffffff1a", cssVar: "--key" },
			"ink-line": { light: "#0000001f", dark: "#ffffff1f", cssVar: "--line" },
			"ink-pressed": { light: "#ffffff8a", dark: "#ffffff17", cssVar: "--pressed" },
			"bar-text": { light: "#000000e0", dark: "#ffffff", cssVar: "--bar-text" },
			"bar-muted": { light: "#000000cc", dark: "#ffffffcc", cssVar: "--bar-muted" },
			"bar-accent": { light: "#000000e0", dark: "#ffffff", cssVar: "--bar-accent" },
			"bar-palette": { light: "#f6f4f0", dark: "#1e1d1c", cssVar: "--bar-palette" },
			"bar-key": { light: "#00000012", dark: "#ffffff1a", cssVar: "--bar-key" },
			"bar-line": { light: "#0000001f", dark: "#ffffff1f", cssVar: "--bar-line" },
			"bar-pressed": { light: "#00000024", dark: "#ffffff24", cssVar: "--bar-pressed" },
		},
		hostScheme: {
			"bar-scheme": { fallback: "light", cssVar: "--bar-scheme" },
		},
	}))
	.extend((t) => ({
		color: {
			"toggle-track": t.hostColor["ink-pressed"],
			"toggle-edge": t.hostColor["ink-line"],
		},
	}))

const widgetColors = (prefix: "ink" | "bar") => {
	const h = <K extends "text" | "muted" | "accent" | "palette" | "key" | "line" | "pressed">(name: K) =>
		barkWidgetTokens.hostColor[`${prefix}-${name}`]
	return {
		fg: h("text"),
		"muted-fg": h("muted"),
		"fg-2": h("muted"),
		"fg-3": mix(h("text"), h("palette"), 0.28, { space: "srgb" }),
		bg: h("palette"),
		surface: h("palette"),
		border: h("line"),
		"border-hover": h("line"),
		separator: h("line"),
		input: alpha(h("text"), 0.25),
		primary: h("accent"),
		"primary-fg": h("palette"),
		"primary-subtle": alpha(h("accent"), 0.15),
		"primary-subtle-fg": h("accent"),
		"accent-fg": h("accent"),
		secondary: h("key"),
		"secondary-fg": h("text"),
		"secondary-hover": alpha(h("text"), 0.17),
		"toggle-track": h("pressed"),
		"toggle-edge": h("line"),
		"chip-selected": alpha(h("accent"), 0.08),
		"chip-selected-border": alpha(h("accent"), 0.5),
		"success-subtle": alpha("#10b981", 0.16),
		"success-subtle-fg": mix("#10b981", h("text"), 0.4, { space: "srgb" }),
		"warning-subtle": alpha("#f59e0b", 0.16),
		"warning-subtle-fg": mix("#f59e0b", h("text"), 0.4, { space: "srgb" }),
		"danger-subtle": alpha("#ef4444", 0.16),
		"danger-subtle-fg": mix("#ef4444", h("text"), 0.4, { space: "srgb" }),
		"info-subtle": alpha("#0ea5e9", 0.16),
		"info-subtle-fg": mix("#0ea5e9", h("text"), 0.4, { space: "srgb" }),
	}
}

export const widgetTheme = createTheme(barkWidgetTokens, {
	name: "widget",
	color: widgetColors("ink"),
})

export const widgetBarTheme = widgetTheme.extend({
	name: "widgetBar",
	colorScheme: barkWidgetTokens.hostScheme["bar-scheme"],
	color: widgetColors("bar"),
})

/** Symbolic Tessera v4 engine for mod widgets, reusing Hazel tokens & styles directly. */
export const barkWidgetsEngine = createEngine(barkWidgetTokens, { colorMode: "symbolic" })
const widgetRune = bindBarkRune(barkWidgetsEngine, { glass: true }, derivedRunePalette)

// Part-level widget styles that complement `hazelStyles` for Bark's Rune widget helper tree.
const widgetPartStyles = createStyles({
	spacer: { grow: true },
	dividerLine: { width: "full", height: 1, background: barkWidgetTokens.color.border },
	progressRoot: { layout: "column", gap: barkWidgetTokens.space[1], grow: true },
	progressLabel: { text: barkWidgetTokens.text.caption, color: barkWidgetTokens.color["muted-fg"] },
	checkboxControl: {
		layout: "row",
		align: "center",
		justify: "center",
		minHeight: 24,
	},
	checkboxBox: {
		layout: "row",
		align: "center",
		justify: "center",
		size: 16,
		radius: barkWidgetTokens.radius.sm,
		ring: { color: barkWidgetTokens.color.input, width: 1 },
		selected: {
			background: barkWidgetTokens.color.primary,
			color: barkWidgetTokens.color["primary-fg"],
			ring: null,
		},
	},
	toggleText: { layout: "column", gap: 2, shrink: true },
	toggleLabel: { text: barkWidgetTokens.text.label, color: barkWidgetTokens.color.fg },
	toggleDescription: { text: barkWidgetTokens.text.caption, color: barkWidgetTokens.color["muted-fg"] },
	badgeDetail: { text: barkWidgetTokens.text.caption, color: barkWidgetTokens.color["muted-fg"] },
	buttonDetail: { text: barkWidgetTokens.text.caption, opacity: 0.75 },
	buttonIcon: variants({
		base: { size: 16 },
		variants: {
			size: {
				xsmall: { size: 14 },
				toolbar: { size: 16 },
				small: { size: 16 },
				regular: { size: 18 },
				large: { size: 20 },
			},
		},
		defaultVariants: { size: "regular" },
	}),
	empty: {},
})

type ButtonVariant = NonNullable<Parameters<typeof hazelStyles.button>[0]>["variant"]
type ButtonSize = NonNullable<Parameters<typeof hazelStyles.button>[0]>["size"]
type BadgeTone = NonNullable<Parameters<typeof hazelStyles.badge>[0]>["tone"]
type BadgeAppearance = NonNullable<Parameters<typeof hazelStyles.badge>[0]>["appearance"]
type BadgeSize = NonNullable<Parameters<typeof hazelStyles.badge>[0]>["size"]
type StackAxis = NonNullable<Parameters<typeof hazelStyles.stack>[0]>["axis"]
type StackDensity = NonNullable<Parameters<typeof hazelStyles.stack>[0]>["density"]
type StackAlign = NonNullable<Parameters<typeof hazelStyles.stack>[0]>["align"]
type StackInset = NonNullable<Parameters<typeof hazelStyles.stack>[0]>["inset"]
type TextRole = NonNullable<Parameters<typeof hazelStyles.text>[0]>["role"]
type TextTone = NonNullable<Parameters<typeof hazelStyles.text>[0]>["tone"]

const buttonSizeOf = (size: string | undefined): ButtonSize => {
	switch (size) {
		case "xs":
		case "xsmall":
			return "xsmall"
		case "sm":
		case "small":
			return "small"
		case "toolbar":
			return "toolbar"
		case "lg":
		case "large":
			return "large"
		default:
			return "regular"
	}
}

function selectWidgetStyle(
	target: string,
	part: string | undefined,
	options: Readonly<Record<string, string | undefined>>,
	flags: ReadonlySet<string>,
	states: ReadonlySet<string>,
): Style {
	switch (target) {
		case "stack":
			return part
				? widgetPartStyles.empty
				: hazelStyles.stack({
						axis: (options.axis as StackAxis) ?? "vertical",
						density: (options.density as StackDensity) ?? "regular",
						align: options.align as StackAlign | undefined,
						inset: options.inset as StackInset | undefined,
					})
		case "spacer":
			return widgetPartStyles.spacer
		case "text":
			return hazelStyles.text({
				role: (options.role as TextRole) ?? "body",
				tone: (options.tone as TextTone) ?? "default",
				strong: flags.has("strong") ? true : undefined,
				numeric: flags.has("numeric") ? true : undefined,
				truncate: flags.has("truncate") ? true : undefined,
			})
		case "divider":
			if (part === "line" || part?.startsWith("line")) return widgetPartStyles.dividerLine
			return hazelStyles.dividerRow
		case "badge":
			if (part === "detail") return widgetPartStyles.badgeDetail
			if (part) return widgetPartStyles.empty
			return hazelStyles.badge({
				tone: (options.tone as BadgeTone) ?? "neutral",
				appearance: (options.appearance as BadgeAppearance) ?? "solid",
				size: (options.size as BadgeSize) ?? "regular",
				pill: flags.has("pill") ? true : undefined,
			})
		case "progress":
			if (part === "track") return hazelStyles.progressTrack
			if (part === "label") return widgetPartStyles.progressLabel
			return widgetPartStyles.progressRoot
		case "button": {
			const size = buttonSizeOf(options.size)
			if (part === "icon" || part === "trailingIcon") return widgetPartStyles.buttonIcon({ size })
			if (part === "detail") return widgetPartStyles.buttonDetail
			if (part) return widgetPartStyles.empty
			return hazelStyles.button({
				variant: (options.variant as ButtonVariant) ?? "primary",
				size,
				iconOnly: flags.has("iconOnly") ? true : undefined,
				circle: flags.has("circle") ? true : undefined,
			})
		}
		case "toggle":
			if (part === "text") return widgetPartStyles.toggleText
			if (part === "label") return widgetPartStyles.toggleLabel
			if (part === "description") return widgetPartStyles.toggleDescription
			if (part === "box") return widgetPartStyles.checkboxBox
			if (part === "control") {
				return options.appearance === "checkbox"
					? widgetPartStyles.checkboxControl
					: hazelStyles.toggleTrack({ checked: states.has("selected") })
			}
			if (part === "thumb") return hazelStyles.toggleThumb
			return hazelStyles.toggleRow
		default:
			return widgetPartStyles.empty
	}
}

/** Resolves a Hazel widget control or part in Bark's `widget` / `widgetBar` theme at compact size class. */
export const resolveWidgetStyle = (
	target: string,
	bar: boolean,
	query?: {
		readonly part?: string
		readonly options?: Readonly<Record<string, string | undefined>>
		readonly flags?: ReadonlyArray<string>
		readonly states?: ReadonlyArray<"selected" | "disabled" | "loading">
	},
): Readonly<Record<string, string>> => {
	const flags = new Set(query?.flags ?? [])
	const stateSet = new Set(query?.states ?? [])
	const style = selectWidgetStyle(target, query?.part, query?.options ?? {}, flags, stateSet)
	const resolveStates: Array<"selected" | "disabled"> = []
	if (stateSet.has("selected")) resolveStates.push("selected")
	if (stateSet.has("disabled")) resolveStates.push("disabled")
	const ctx: ResolveContext = {
		theme: bar ? widgetBarTheme : widgetTheme,
		sizeClass: "compact",
		states: resolveStates.length ? resolveStates : undefined,
	}
	return widgetRune.resolve(style, ctx)
}

export type WidgetColorToken = Parameters<typeof barkWidgetsEngine.resolveColor>[0]

/** Resolves a named semantic colour token in Bark's `widget` / `widgetBar` theme to a Rune tint string. */
export const resolveWidgetColor = (token: WidgetColorToken, bar: boolean): string =>
	serializeBarkRuneColor(
		barkWidgetsEngine.resolveColor(token, { theme: bar ? widgetBarTheme : widgetTheme }),
		derivedRunePalette,
	)
