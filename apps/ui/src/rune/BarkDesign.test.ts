import { describe, expect, it } from "vitest"
import { backdropOf, DEFAULT_THEME } from "@bark/protocol"
import {
	barkEngine,
	barkThemes,
	barkTokens,
	bindBarkRune,
	controlStyles,
	evaluateDerivedPalette,
	extensionStyles,
	formSheetStyles,
	macPopoverStyles,
	paletteStyles,
	panelStyles,
	popoverStyles,
	profileEditorStyles,
	promptPopoverStyles,
	resolveStyle,
	serializeBarkRuneColor,
	settingsStyles,
} from "./BarkDesign.ts"
import { panelFrame, rowTitleWidth } from "../design/Palette.ts"
import { surfaces } from "./sheets/Motion.ts"
import { PALETTE_EXIT_MS, EXIT_EARLY_MS, PEEK_EXIT_MS, SHEET_EXIT_MS } from "../overlay-exit.ts"
import { themePaint } from "./Styles.ts"
import {
	barkWidgetTokens,
	resolveWidgetColor,
	resolveWidgetStyle,
	widgetBarTheme,
	widgetTheme,
} from "./WidgetDesign.ts"

describe("BarkDesign declarative Tessera v4 style system", () => {
	it("keeps shape and themed fallback independent of native glass availability", () => {
		const native = bindBarkRune(barkEngine, { glass: true })
		const reduced = bindBarkRune(barkEngine, { glass: true, reduceTransparency: true })
		const unsupported = bindBarkRune(barkEngine, {})
		for (const [style, token, paint] of [
			[panelStyles.menuPanel, "floating", "sheet"],
			[panelStyles.sitePanel, "floating", "sheet"],
			[panelStyles.findBarBar, "floating", "sheet"],
			[panelStyles.sidebarFloating, "elevated", "ink-palette"],
			[panelStyles.menuDarkPanel, "menu", "new-menu"],
			[panelStyles.folderPreview, "preview", "#1d1c1f"],
			[panelStyles.downloadsPanel, "elevated", "ink-palette"],
		] as const) {
			const attrs = native.resolve(style)
			expect(attrs).toMatchObject({
				material: "glass",
				materialVariant: "regular",
				materialToken: token,
				materialFallback: paint,
			})
			expect(attrs).not.toHaveProperty("fill")
			expect(attrs).not.toHaveProperty("glass")
			expect(resolveStyle(style)).toMatchObject(attrs)
			const { material, ...rest } = attrs
			expect(material).toBe("glass")
			for (const binding of [unsupported, reduced]) {
				expect(binding.resolve(style)).toEqual({ ...rest, fill: paint })
			}
		}
		expect(native.resolve(panelStyles.paletteCommandPanel, { theme: barkThemes.palette })).toMatchObject({
			material: "glass",
			clip: "1",
			radius: "18",
		})
		expect(reduced.resolve(panelStyles.paletteCommandPanel, { theme: barkThemes.palette })).toMatchObject(
			{
				fill: "ink-palette",
				shadow: "palette",
			},
		)
		expect(native.resolve(paletteStyles.sheetBackdrop, { theme: barkThemes.palette })).not.toHaveProperty(
			"material",
		)
		expect(native.resolve(paletteStyles.sheetPanel, { theme: barkThemes.palette })).not.toHaveProperty(
			"material",
		)
	})

	it("resolves permission colors and glyph sizes for default and mac popover styles", () => {
		for (const [scope, side, glyphStyle, rowIconStyle] of [
			["popovers", "18", popoverStyles.siteGlyph, popoverStyles.siteRowIcon],
			["macPopovers", "16", macPopoverStyles.siteGlyph, macPopoverStyles.siteRowIcon],
			["macSettings", "16", macPopoverStyles.siteGlyph, macPopoverStyles.siteRowIcon],
		] as const) {
			const theme = barkThemes[scope]
			expect(resolveStyle(glyphStyle, { theme })).toMatchObject({ width: side, height: side })
			const checked = resolveStyle(rowIconStyle({ state: "checked" }), { theme })
			const blocked = resolveStyle(rowIconStyle({ state: "invalid" }), { theme })
			expect(blocked.color).toBe("blocked")
			if (scope === "popovers") {
				expect(checked).toMatchObject({ fill: "on", color: "on-glyph" })
				expect(blocked.fill).toBe("blocked@0.18")
			} else {
				expect(checked.color).toBe("ink-accent")
				expect(checked).not.toHaveProperty("fill")
				expect(blocked).not.toHaveProperty("fill")
			}
		}
	})

	it("memoizes style resolution by style and theme and reuses equivalent widget queries", () => {
		const nav = resolveStyle(settingsStyles.navTitle, { theme: barkThemes.settings })
		const panel = resolveStyle(settingsStyles.panelTitle, { theme: barkThemes.settings })
		expect(nav).toMatchObject({ size: "16" })
		expect(panel).toMatchObject({ size: "22" })
		expect(resolveStyle(settingsStyles.navTitle, { theme: barkThemes.settings })).toBe(nav)
		const button = resolveWidgetStyle("button", false, { options: { variant: "primary", size: "md" } })
		expect(resolveWidgetStyle("button", false, { options: { size: "md", variant: "primary" } })).toBe(
			button,
		)
		expect(resolveWidgetStyle("button", true, { options: { size: "md", variant: "primary" } })).not.toBe(
			button,
		)
	})

	it("fits palette and form detents and clamps mod geometry on tiny windows", () => {
		expect(panelFrame(1000, 1000, false, "medium")).toEqual({
			width: 640,
			left: 180,
			top: 180,
			maxHeight: 600,
		})
		expect(panelFrame(1000, 1000, true, "large", "320")).toEqual({
			width: 520,
			left: 240,
			top: 180,
			maxHeight: 520,
		})
		expect(panelFrame(440, 300, false, undefined, "350")).toEqual({
			width: 424,
			height: 284,
			left: 8,
			top: 8,
		})
		expect(panelFrame(15, 15, false, undefined, "-100")).toMatchObject({ width: 1, height: 1 })
		expect(rowTitleWidth(64)).toBe(1)
	})

	it("keeps the native sheet and scrim on the same clock inside the host removal budget", () => {
		for (const [panel, scrim, budget] of [
			[surfaces.palette, surfaces.scrim, PALETTE_EXIT_MS],
			[surfaces.peek, surfaces.peekScrim, PEEK_EXIT_MS],
			[surfaces.importSheet, surfaces.importScrim, SHEET_EXIT_MS],
		] as const) {
			expect(panel.exit.curve).toEqual(scrim.exit.curve)
			const period = (2 * Math.PI * 1000) / Math.sqrt(panel.exit.curve.k)
			expect(period).toBeCloseTo((budget - EXIT_EARLY_MS) * 0.94)
			expect(panel.exit.pose?.opacity).toBe(0)
		}
	})

	it("remaps TopBar adaptive contrast channels and shadowScheme transitively via topBar theme", () => {
		expect(barkThemes.topBar.name).toBe("topBar")

		const fgInDefault = serializeBarkRuneColor(barkEngine.resolveColor("fg"))
		const fgInTopBar = serializeBarkRuneColor(barkEngine.resolveColor("fg", { theme: barkThemes.topBar }))
		const dividerInDefault = serializeBarkRuneColor(barkEngine.resolveColor("divider"))
		const dividerInTopBar = serializeBarkRuneColor(
			barkEngine.resolveColor("divider", { theme: barkThemes.topBar }),
		)

		expect(fgInDefault).toBe("ink-text")
		expect(fgInTopBar).toBe("bar-text")
		// Derived token `divider` (`alpha(t.color.fg, 0.09)`) transitively re-evaluates to `bar-text@0.09`!
		expect(dividerInDefault).toBe("ink-text@0.09")
		expect(dividerInTopBar).toBe("bar-text@0.09")

		// Elevated panel under `barkThemes.topBar` binds `shadowScheme: "bar-scheme"` from `hostScheme`.
		const cardInTopBar = resolveStyle(paletteStyles.sheetPanel, { theme: barkThemes.topBar })
		expect(cardInTopBar.shadow).toBe("palette")
		expect(cardInTopBar.shadowScheme).toBe("bar-scheme")
	})

	it("resolves theme-scoped styles cleanly across Bark views without imperative resets", () => {
		const paletteInput = resolveStyle(controlStyles.textFieldInput(), { theme: barkThemes.palette })
		const formInput = resolveStyle(formSheetStyles.textFieldInput, { theme: barkThemes.formSheet })
		const settingsInput = resolveStyle(settingsStyles.textFieldInput, { theme: barkThemes.settings })
		const promptInput = resolveStyle(promptPopoverStyles.textFieldInput, {
			theme: barkThemes.promptPopover,
		})
		const pickerInput = resolveStyle(profileEditorStyles.textFieldInput, {
			theme: barkThemes.profileEditor,
		})

		expect(paletteInput.fill).toBe("ink-key")
		expect(paletteInput.height).toBe("26")
		expect(formInput.fill).toBe("ink-card")
		expect(formInput.shadows).toBe("0 0 0 1 ink-line inset")
		expect(formInput.focusShadows).toBe("0 0 0 1 ink-accent inset;0 0 0 3 ink-accent@0.18")
		expect(settingsInput.height).toBe("28")
		expect(settingsInput.fill).toBeUndefined()
		expect(promptInput.fill).toBe("well")
		expect(promptInput.focusRing).toBe("4 0 focus")
		expect(pickerInput.autofocus).toBe("1")
		expect(pickerInput.focusFill).toBe("well")

		expect(resolveStyle(settingsStyles.closeButton, { theme: barkThemes.settings })).toMatchObject({
			width: "28",
			height: "28",
			radius: "14",
			color: "ink-muted",
			hover: "ink-line",
			pressScale: "0.96",
		})
		expect(
			resolveStyle(extensionStyles.mark({ surface: "about" }), { theme: barkThemes.settings }),
		).toMatchObject({
			width: "48",
			height: "48",
			radius: "12",
			fill: "cedar",
			color: "#ffffff",
		})
	})

	it("evaluates derived palette entries for O(1) live theme dragging", () => {
		const primaryBtn = resolveWidgetStyle("button", false, {
			options: { variant: "primary", size: "md" },
		})
		expect(primaryBtn.fill).toBe("ink-accent")
		expect(primaryBtn.hoverFill).toBeDefined()

		const lightPaint = themePaint({ backdrop: backdropOf(DEFAULT_THEME, "Light"), page: null })
		const darkPaint = themePaint({ backdrop: backdropOf(DEFAULT_THEME, "Dark"), page: null })
		const derivedLight = evaluateDerivedPalette(lightPaint)
		const derivedDark = evaluateDerivedPalette(darkPaint)

		const keys = Object.keys(derivedLight)
		expect(keys.length).toBeGreaterThan(0)
		for (const key of keys) {
			expect(key.startsWith("ts-derived-")).toBe(true)
			expect(derivedLight[key]).toMatch(/^#[0-9a-f]{6,8}$/)
			expect(derivedDark[key]).toMatch(/^#[0-9a-f]{6,8}$/)
		}
		expect(derivedLight).not.toEqual(derivedDark)
	})

	it("layers Bark widgets on upstream Hazel tokens and styles via hazelTokens.extend(...)", () => {
		expect(barkWidgetTokens.$tokens).toBe(true)
		expect(barkTokens.$tokens).toBe(true)
		expect(widgetTheme.name).toBe("widget")
		expect(widgetBarTheme.name).toBe("widgetBar")

		const barText = resolveWidgetColor("fg", true)
		const sidebarText = resolveWidgetColor("fg", false)
		expect(sidebarText).toBe("ink-text")
		expect(barText).toBe("bar-text")

		const widgetToggleOn = resolveWidgetStyle("toggle", false, {
			part: "box",
			options: { style: "checkbox" },
			states: ["selected"],
		})
		expect(widgetToggleOn.fill).toBe("ink-accent")

		const barToggleOn = resolveWidgetStyle("toggle", true, {
			part: "box",
			options: { style: "checkbox" },
			states: ["selected"],
		})
		expect(barToggleOn.fill).toBe("bar-accent")
	})
})
