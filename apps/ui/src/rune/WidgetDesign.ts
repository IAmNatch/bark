/**
 * Bark's Widget Design Pack: layers `widget` and `widgetBar` surfaces onto Hazel's canonical
 * `hazelSystem` via `extendSystem(hazelSystem, ...)` so mod widgets resolve directly from Hazel's
 * compiled recipes in symbolic mode (zero hand-ported Tessera recipes in `Widgets.ts`).
 */
import { hazelSystem } from "@mapletechlabs/tessera/ui/hazel"
import {
	alpha,
	compileLinkedTheme,
	extendSystem,
	hostColor,
	linkSheetsResult,
	lit,
	mixSrgb,
	same,
	themed,
	type ResolveQuery,
	type State,
} from "@mapletechlabs/tessera/style"
import { Result } from "effect"
import { derivedRunePalette, normalizeRuneColor, toBarkRuneAttrs } from "./BarkDesign.ts"

const widgetTokens = (prefix: "ink" | "bar") => {
	const h = (name: string) => hostColor(`${prefix}-${name}` as never)
	return {
		fg: h("text"),
		"muted-fg": h("muted"),
		"fg-2": h("muted"),
		"fg-3": mixSrgb(h("text"), 72, h("palette")),
		bg: h("palette"),
		border: h("line"),
		"border-hover": h("line"),
		input: alpha(h("text"), 0.25),
		primary: h("accent"),
		"primary-fg": h("palette"),
		"primary-icon": h("palette"),
		"primary-icon-hover": h("palette"),
		"primary-hover": mixSrgb(lit("#000000"), 10, h("accent")),
		"primary-subtle": alpha(h("accent"), 0.15),
		"accent-fg": h("accent"),
		secondary: h("key"),
		"secondary-fg": h("text"),
		"secondary-hover": alpha(h("text"), 0.17),
		"secondary-icon-hover": h("text"),
		"secondary-half": alpha(h("key"), 0.5),
		"toggle-track": h("pressed"),
		"toggle-edge": h("line"),
		"chip-selected": alpha(h("accent"), 0.08),
		"chip-selected-border": alpha(h("accent"), 0.5),
		"success-subtle": alpha(lit("#10b981"), 0.16),
		"success-subtle-fg": mixSrgb(lit("#10b981"), 60, h("text")),
		"warning-subtle": alpha(lit("#f59e0b"), 0.16),
		"warning-subtle-fg": mixSrgb(lit("#f59e0b"), 60, h("text")),
		"danger-subtle": alpha(lit("#ef4444"), 0.16),
		"danger-subtle-fg": mixSrgb(lit("#ef4444"), 60, h("text")),
		"danger-tint": alpha(lit("#ef4444"), 0.12),
		"info-subtle": alpha(lit("#0ea5e9"), 0.16),
		"info-subtle-fg": mixSrgb(lit("#0ea5e9"), 60, h("text")),
	}
}

export const barkWidgetsSystem = extendSystem(hazelSystem, {
	name: "bark-widgets",
	tokens: {
		hostColor: {
			"ink-text": { fallback: themed(lit("#18181b"), lit("#fafafa")) },
			"ink-muted": { fallback: themed(lit("#52525b"), lit("#a1a1aa")) },
			"ink-accent": { fallback: same(lit("#c2542d")) },
			"ink-palette": { fallback: themed(lit("#f6f4f0"), lit("#1e1d1c")) },
			"ink-key": { fallback: themed(lit("#00000012"), lit("#ffffff1a")) },
			"ink-line": { fallback: themed(lit("#0000001f"), lit("#ffffff1f")) },
			"ink-pressed": { fallback: themed(lit("#ffffff8a"), lit("#ffffff17")) },
			"bar-text": { fallback: themed(lit("#000000e0"), lit("#ffffff")) },
			"bar-muted": { fallback: themed(lit("#000000cc"), lit("#ffffffcc")) },
			"bar-accent": { fallback: themed(lit("#000000e0"), lit("#ffffff")) },
			"bar-palette": { fallback: themed(lit("#f6f4f0"), lit("#1e1d1c")) },
			"bar-key": { fallback: themed(lit("#00000012"), lit("#ffffff1a")) },
			"bar-line": { fallback: themed(lit("#0000001f"), lit("#ffffff1f")) },
			"bar-pressed": { fallback: themed(lit("#00000024"), lit("#ffffff24")) },
		},
		hostScheme: {
			"bar-scheme": { fallback: "light", cssVar: "--bar-scheme" },
		},
	},
	configure: (b) => ({
		surfaces: [
			b.defineSurface({
				name: "widget",
				tokens: { color: widgetTokens("ink") },
			}),
			b.defineSurface({
				name: "widgetBar",
				extends: "widget",
				colorScheme: { hostScheme: "bar-scheme", cssVar: "--bar-scheme" },
				tokens: { color: widgetTokens("bar") },
			}),
		],
	}),
})

/** Compiled symbolic theme for mod widgets, reusing all Hazel recipes without hand-porting. */
export const barkWidgetsTheme = compileLinkedTheme(Result.getOrThrow(linkSheetsResult(barkWidgetsSystem)), {
	colorMode: "symbolic",
})

const widgetAttributes = barkWidgetsTheme.bind((value) => toBarkRuneAttrs(value))

/** Resolves a Hazel primitive or part in Bark's `widget` / `widgetBar` surface at the compact size class. */
export const resolveWidgetStyle = (
	target: string,
	bar: boolean,
	query?: {
		readonly part?: string
		readonly options?: Readonly<Record<string, string | undefined>>
		readonly flags?: ReadonlyArray<string>
		readonly states?: ReadonlyArray<State>
	},
): Readonly<Record<string, string>> => {
	const surface = bar ? "widgetBar" : "widget"
	const cleanOpts = query?.options
		? Object.fromEntries(
				Object.entries(query.options).filter(
					(entry): entry is [string, string] => entry[1] !== undefined,
				),
			)
		: undefined
	const fullQuery: ResolveQuery = {
		target,
		surface,
		sizeClass: "compact",
		part: query?.part,
		options: cleanOpts,
		flags: query?.flags,
		states: query?.states,
	}
	return widgetAttributes(fullQuery)
}

export type WidgetColorToken = Parameters<typeof barkWidgetsTheme.resolveColor>[0]

/** Resolves a named semantic colour token in Bark's `widget` / `widgetBar` surface to a Rune tint string. */
export const resolveWidgetColor = (token: WidgetColorToken, bar: boolean): string =>
	normalizeRuneColor(
		derivedRunePalette.intern(
			barkWidgetsTheme.resolveColor(token, { surface: bar ? "widgetBar" : "widget" }),
		),
	)
