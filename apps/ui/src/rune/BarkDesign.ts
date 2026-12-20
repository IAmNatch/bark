import {
	compileLinkedTheme,
	parseColor,
	type RecipeTarget,
	type ResolvedInteractive,
	type ResolvedShadowLayer,
	type ResolveQuery,
	type Rgba,
	type State,
	type SymbolicColor,
	linkSheetsResult,
} from "@mapletechlabs/tessera/style"
import { bindRune, toRuneAttrs, type DerivedRunePalette } from "@mapletechlabs/tessera/rune"
import { Result } from "effect"
import { panelStyles } from "./sheets/Materials.ts"
import { b } from "./sheets/Tokens.ts"
import {
	paletteSheet,
	paletteSearchField,
	paletteList,
	paletteSection,
	paletteItem,
	paletteBandRole,
	paletteHeaderRole,
	paletteBandTextRole,
	paletteBannerActionRole,
	formHeaderRole,
	formFooterRole,
	formStatusRole,
	paletteSurface,
} from "./sheets/Palette.ts"
import {
	paletteChoiceGroup,
	paletteTextField,
	paletteTextArea,
	paletteToggle,
	paletteButton,
	paletteBanner,
	paletteEmptyState,
	paletteScroll,
	paletteStack,
	paletteText,
	paletteSpacer,
	baseHeading,
	baseTabBar,
	baseFrame,
	baseProperty,
	baseSelect,
	baseSlider,
	baseBadge,
	baseGrid,
	baseImage,
	baseDivider,
	basePopover,
	baseDialog,
} from "./sheets/Controls.ts"
import {
	barkLinkCapsuleExt,
	barkToastPillExt,
	barkMarkExt,
	barkTileExt,
	barkProfileMarkExt,
	barkThemeSwatchExt,
	barkWindowPreviewExt,
} from "./sheets/Extensions.ts"
import { settingsRoles, settingsSurface } from "./sheets/Settings.ts"
import {
	popoverRoles,
	promptPopoverSurface,
	popoversSurface,
	macPopoverSurface,
	macSettingsSurface,
} from "./sheets/Popovers.ts"
import { cardRoles, profileEditorSurface, downloadsSurface, cardsSurface } from "./sheets/Cards.ts"
import { peekLittleRoles, peekSurface, littleArcSurface } from "./sheets/Peek.ts"
import { topBarSurface, formSheetSurface, switcherSurface, findBarSurface } from "./sheets/Chrome.ts"

export {
	type BarkHost,
	barkTokens,
	PALETTE_FIELD,
	SWITCHER_MEASURES,
	FIND_BAR_HEIGHT,
	FIND_BAR_WIDTH,
	PICKER_CHOICE_SIZE,
} from "./sheets/Tokens.ts"
export {
	paletteSurface,
	settingsSurface,
	promptPopoverSurface,
	popoversSurface,
	profileEditorSurface,
	downloadsSurface,
	cardsSurface,
	peekSurface,
	littleArcSurface,
	topBarSurface,
	formSheetSurface,
	switcherSurface,
	findBarSurface,
}

export const barkSystem = b.defineSystem({
	name: "bark",
	recipes: [
		paletteSheet,
		paletteSearchField,
		paletteList,
		paletteSection,
		paletteItem,
		paletteChoiceGroup,
		paletteTextField,
		paletteTextArea,
		paletteToggle,
		paletteButton,
		paletteBanner,
		paletteEmptyState,
		paletteScroll,
		paletteStack,
		paletteText,
		paletteSpacer,
		baseHeading,
		baseTabBar,
		baseFrame,
		baseProperty,
		baseSelect,
		baseSlider,
		baseBadge,
		baseGrid,
		baseImage,
		baseDivider,
		basePopover,
		baseDialog,
		paletteBandRole,
		paletteHeaderRole,
		paletteBandTextRole,
		paletteBannerActionRole,
		formHeaderRole,
		formFooterRole,
		formStatusRole,
		barkLinkCapsuleExt,
		barkToastPillExt,
		barkMarkExt,
		barkTileExt,
		barkProfileMarkExt,
		barkThemeSwatchExt,
		barkWindowPreviewExt,
		...settingsRoles,
		...panelStyles,
		...popoverRoles,
		...cardRoles,
		...peekLittleRoles,
	],
	surfaces: [
		topBarSurface,
		paletteSurface,
		formSheetSurface,
		settingsSurface,
		switcherSurface,
		findBarSurface,
		promptPopoverSurface,
		profileEditorSurface,
		downloadsSurface,
		peekSurface,
		popoversSurface,
		macPopoverSurface,
		macSettingsSurface,
		cardsSurface,
		littleArcSurface,
	],
})

/** Compiled immutable symbolic theme snapshot for Bark's Rune renderer. */
const sheets = Result.getOrThrow(linkSheetsResult(barkSystem))
export const barkTheme = compileLinkedTheme(sheets, { colorMode: "symbolic" })

// Bark understands the material operation on every platform. The native host
// picks its fallback at paint time, including on live accessibility changes.
const capabilities = { glass: true }
const rune = bindRune(barkTheme, undefined, capabilities)
/** Shared derived palette table for complex symbolic colours across Bark and widgets. */
export const derivedRunePalette = rune.palette

/** Number of derived palette entries currently interned (checked by `Host.ts` to sync root palette). */
export const derivedPaletteSize = () => derivedRunePalette.entries().length

const OPAQUE_HEX = /#([0-9a-f]{6})ff\b/gi
const COLOR_ATTRS = new Set([
	"fill",
	"color",
	"border",
	"ruleTop",
	"ruleBottom",
	"ring",
	"shadows",
	"focusShadows",
	"focusRing",
	"hover",
	"hoverFill",
	"hoverColor",
	"press",
	"pressFill",
	"groupFill",
	"linear",
	"caret",
	"placeholderInk",
	"selection",
	"selectionInk",
])

/** Normalizes 8-digit opaque hex `#rrggbbff` to 6-digit `#rrggbb` to match Rune's canonical wire format. */
export const normalizeRuneColor = (value: string): string => value.replace(OPAQUE_HEX, "#$1")

const formatNum = (n: number): string => String(Math.round(n * 10000) / 10000)

const formatThemedShadow = (
	light: ReadonlyArray<ResolvedShadowLayer<SymbolicColor>>,
	dark: ReadonlyArray<ResolvedShadowLayer<SymbolicColor>> | undefined,
	derived: DerivedRunePalette,
): string =>
	light
		.map((l, i) => {
			const d = dark?.[i]
			const lc = normalizeRuneColor(derived.intern(l.color))
			const dc = d !== undefined ? normalizeRuneColor(derived.intern(d.color)) : lc
			const c =
				d !== undefined && lc !== dc
					? normalizeRuneColor(derived.intern({ kind: "themed", light: l.color, dark: d.color }))
					: lc
			return `${formatNum(l.x)} ${formatNum(l.y)} ${formatNum(l.blur)} ${formatNum(l.spread)} ${c}${l.inset ? " inset" : ""}`
		})
		.join(";")

/** Converts a `ResolvedInteractive<SymbolicColor>` into Rune wire attributes with Bark conventions. */
export const toBarkRuneAttrs = (
	resolved: ResolvedInteractive<SymbolicColor>,
	derived: DerivedRunePalette = derivedRunePalette,
): Record<string, string> => {
	const attrs = toRuneAttrs(resolved, derived, capabilities)
	// Preserve dual-scheme inline shadows when light and dark layers differ
	if (
		resolved.rest.shadow !== undefined &&
		resolved.rest.shadow.token === undefined &&
		resolved.rest.shadow.dark !== undefined &&
		resolved.rest.shadow.light.length > 0
	) {
		attrs.shadows = formatThemedShadow(resolved.rest.shadow.light, resolved.rest.shadow.dark, derived)
	}
	const focusShadow =
		resolved.focusVisible?.set.shadow ?? resolved.focusWithin?.set.shadow ?? resolved.focus?.set.shadow
	if (focusShadow !== undefined && focusShadow.dark !== undefined && focusShadow.light.length > 0) {
		attrs.focusShadows = formatThemedShadow(focusShadow.light, focusShadow.dark, derived)
	}
	// Map `windowDrag` escape hatch to Rune's `drag` wire attribute
	if (attrs.windowDrag !== undefined) {
		attrs.drag = attrs.windowDrag
		delete attrs.windowDrag
	}
	// Normalize opaque `#rrggbbff` -> `#rrggbb` in color-bearing attributes
	for (const key of Object.keys(attrs)) {
		if (COLOR_ATTRS.has(key) && attrs[key] !== undefined) {
			attrs[key] = normalizeRuneColor(attrs[key])
		}
	}
	if (attrs.opacity === "1") delete attrs.opacity
	return attrs
}

/** The palette stays symbolic. Host records share the linked theme's bounded identity cache. */
export const resolveForRune: (query: ResolveQuery) => Readonly<Record<string, string>> = barkTheme.bind(
	(value) => toBarkRuneAttrs(value),
)

/** Resolves a named Bark role (`role: "..."`) directly into Rune attributes. */
export const resolveRole = (
	name: string,
	options?: {
		readonly surface?: string
		readonly options?: Readonly<Record<string, string>>
		readonly flags?: ReadonlyArray<string>
		readonly states?: ReadonlyArray<State>
	},
): Readonly<Record<string, string>> =>
	resolveForRune({
		target: { kind: "role", name } satisfies RecipeTarget,
		...options,
	})

/** Resolves a Bark extension (`extension: "bark.*"`) directly into Rune attributes. */
export const resolveExtension = (
	name: string,
	options?: {
		readonly surface?: string
		readonly part?: string
		readonly options?: Readonly<Record<string, string>>
		readonly flags?: ReadonlyArray<string>
		readonly states?: ReadonlyArray<State>
	},
): Readonly<Record<string, string>> =>
	resolveForRune({
		target: { kind: "extension", name } satisfies RecipeTarget,
		...options,
	})

// AppKit draws these two extensions above the page, outside the embedded Rune document.
export const capsuleMaterial = (name: "bark.linkCapsule" | "bark.toastPill"): "glass" | undefined =>
	rune.attributes({ target: { kind: "extension", name } }).material === "glass" ? "glass" : undefined

/**
 * Evaluates every interned `ts-derived-*` colour against the current root palette table in one O(derived)
 * pass so theme drags update complex/oklab expressions without re-resolving any UI node.
 */
export const evaluateDerivedPalette = (
	paint: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> => {
	if (derivedRunePalette.entries().length === 0) return {}
	const hostRgba: Record<string, Rgba> = {}
	for (const [key, value] of Object.entries(paint)) {
		if (!value.startsWith("#")) continue
		try {
			hostRgba[key] = parseColor(value)
		} catch {
			// Ignore non-colour attributes
		}
	}
	const scheme = paint.scheme === "dark" ? "dark" : "light"
	const evaluated = derivedRunePalette.evaluateAll(hostRgba, scheme)
	const out: Record<string, string> = {}
	for (const [key, hex] of Object.entries(evaluated)) {
		out[key] = normalizeRuneColor(hex)
	}
	return out
}
