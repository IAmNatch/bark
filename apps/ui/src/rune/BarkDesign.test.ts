import { describe, expect, it } from "vitest"
import { backdropOf, DEFAULT_THEME } from "@bark/protocol"
import { bindRune, createDerivedRunePalette } from "@mapletechlabs/tessera/rune"
import {
	barkSystem,
	barkTheme,
	evaluateDerivedPalette,
	resolveExtension,
	resolveForRune,
	resolveRole,
} from "./BarkDesign.ts"
import { panelFrame, rowTitleWidth } from "./sheets/Palette.ts"
import { surfaces } from "./sheets/Motion.ts"
import { PALETTE_EXIT_MS, EXIT_EARLY_MS, PEEK_EXIT_MS, SHEET_EXIT_MS } from "../overlay-exit.ts"
import { themePaint } from "./Styles.ts"
import { barkWidgetsSystem, resolveWidgetColor, resolveWidgetStyle } from "./WidgetDesign.ts"

describe("BarkDesign declarative Tessera style system", () => {
	it("keeps shape and themed fallback independent of native glass availability", () => {
		const native = bindRune(barkTheme, undefined, { glass: true })
		const reduced = bindRune(barkTheme, undefined, { glass: true, reduceTransparency: true })
		const unsupported = bindRune(barkTheme)
		for (const [name, token, paint] of [
			["menu.panel", "floating", "sheet"],
			["site.panel", "floating", "sheet"],
			["findBar.bar", "floating", "sheet"],
			["sidebar.floating", "elevated", "ink-palette"],
			["menu.darkPanel", "menu", "new-menu"],
			["folder.preview", "preview", "#1d1c1fff"],
			["downloads.panel", "elevated", "ink-palette"],
		] as const) {
			const query = { target: "frame", role: name }
			const attrs = native.attributes(query)
			expect(attrs).toMatchObject({
				material: "glass",
				materialVariant: "regular",
				materialToken: token,
				materialFallback: paint,
			})
			expect(attrs).not.toHaveProperty("fill")
			expect(attrs).not.toHaveProperty("glass")
			expect(resolveRole(name)).toMatchObject(attrs)
			const { material, ...rest } = attrs
			expect(material).toBe("glass")
			for (const binding of [unsupported, reduced]) {
				expect(binding.attributes(query)).toEqual({ ...rest, fill: paint })
			}
		}
		const command = { target: "sheet", role: "palette.command", surface: "palette" }
		expect(native.attributes({ ...command, part: "panel" })).toMatchObject({
			material: "glass",
			clip: "1",
			radius: "18",
		})
		expect(reduced.attributes({ ...command, part: "panel" })).toMatchObject({
			fill: "ink-palette",
			shadow: "palette",
		})
		expect(native.attributes({ ...command, part: "backdrop" })).not.toHaveProperty("material")
		expect(native.attributes({ target: "sheet", part: "panel", surface: "palette" })).not.toHaveProperty(
			"material",
		)
	})

	it("resolves permission colors and glyph sizes from the popover surface", () => {
		for (const [surface, side] of [
			["popovers", "18"],
			["macPopovers", "16"],
			["macSettings", "16"],
		] as const) {
			expect(resolveRole("site.glyph", { surface })).toMatchObject({ width: side, height: side })
			const checked = resolveRole("site.rowIcon", { surface, states: ["checked"] })
			const blocked = resolveRole("site.rowIcon", { surface, states: ["invalid"] })
			expect(blocked.color).toBe("blocked")
			if (surface === "popovers") {
				expect(checked).toMatchObject({ fill: "on", color: "on-glyph" })
				expect(blocked.fill).toBe("blocked@0.18")
			} else {
				expect(checked.color).toBe("ink-accent")
				expect(checked).not.toHaveProperty("fill")
				expect(blocked).not.toHaveProperty("fill")
			}
		}
	})

	it("binds by role and surface and reuses equivalent widget queries", () => {
		const base = { target: "frame", surface: "settings" } as const
		const nav = resolveForRune({ ...base, role: "settings.navTitle" })
		const panel = resolveForRune({ ...base, role: "settings.panelTitle" })
		expect(nav).toMatchObject({ ...resolveRole("settings.navTitle"), size: "16" })
		expect(panel).toMatchObject({ ...resolveRole("settings.panelTitle"), size: "22" })
		expect(resolveForRune({ ...base, role: "settings.navTitle" })).toBe(nav)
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

	it("remaps TopBar adaptive contrast channels and shadowScheme transitively via topBar surface", () => {
		expect(barkTheme.surfaceNames).toContain("topBar")
		const palette = createDerivedRunePalette()

		const fgInDefault = palette.intern(barkTheme.resolveColor("fg"))
		const fgInTopBar = palette.intern(barkTheme.resolveColor("fg", { surface: "topBar" }))
		const dividerInDefault = palette.intern(barkTheme.resolveColor("divider"))
		const dividerInTopBar = palette.intern(barkTheme.resolveColor("divider", { surface: "topBar" }))

		expect(fgInDefault).toBe("ink-text")
		expect(fgInTopBar).toBe("bar-text")
		// Derived token `divider` (`alpha("fg", 0.09)`) transitively re-evaluates to `bar-text@0.09`!
		expect(dividerInDefault).toBe("ink-text@0.09")
		expect(dividerInTopBar).toBe("bar-text@0.09")

		// Elevated panel on `topBar` surface binds `shadowScheme: "bar-scheme"` from `hostScheme`.
		const cardInTopBar = resolveForRune({ target: "sheet", part: "panel", surface: "topBar" })
		expect(cardInTopBar.shadow).toBe("palette")
		expect(cardInTopBar.shadowScheme).toBe("bar-scheme")
	})

	it("resolves surface-scoped recipes cleanly across Bark surfaces without imperative resets", () => {
		const paletteInput = resolveForRune({ target: "textField", part: "input", surface: "palette" })
		const formInput = resolveForRune({ target: "textField", part: "input", surface: "formSheet" })
		const settingsInput = resolveForRune({ target: "textField", part: "input", surface: "settings" })
		const promptInput = resolveForRune({ target: "textField", part: "input", surface: "promptPopover" })
		const pickerInput = resolveForRune({ target: "textField", part: "input", surface: "profileEditor" })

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

		// Named semantic roles and custom extensions resolve cleanly in symbolic mode
		expect(resolveRole("settings.closeButton", { surface: "settings" })).toMatchObject({
			width: "28",
			height: "28",
			radius: "14",
			color: "ink-muted",
			hover: "ink-line",
			pressScale: "0.96",
		})
		expect(
			resolveExtension("bark.mark", { surface: "settings", options: { surface: "about" } }),
		).toMatchObject({
			width: "48",
			height: "48",
			radius: "12",
			fill: "cedar",
			color: "#ffffff",
		})
	})

	it("evaluates derived palette entries for O(1) live theme dragging", () => {
		// Trigger resolution of widget & bark styles so symbolic mixes / derived entries are interned
		const primaryBtn = resolveWidgetStyle("button", false, {
			options: { variant: "primary", size: "md" },
		})
		expect(primaryBtn.fill).toBe("ink-accent")
		expect(primaryBtn.hoverFill).toBeDefined()

		const lightPaint = themePaint({ backdrop: backdropOf(DEFAULT_THEME, "Light"), page: null })
		const darkPaint = themePaint({ backdrop: backdropOf(DEFAULT_THEME, "Dark"), page: null })
		const derivedLight = evaluateDerivedPalette(lightPaint)
		const derivedDark = evaluateDerivedPalette(darkPaint)

		// Every interned derived entry evaluates to a valid hex colour and updates when theme palette changes
		const keys = Object.keys(derivedLight)
		for (const key of keys) {
			expect(key.startsWith("ts-derived-")).toBe(true)
			expect(derivedLight[key]).toMatch(/^#[0-9a-f]{6,8}$/)
			expect(derivedDark[key]).toMatch(/^#[0-9a-f]{6,8}$/)
		}
		if (keys.length > 0) {
			expect(derivedLight).not.toEqual(derivedDark)
		}
	})

	it("layers Bark widgets on upstream Hazel recipes via extendSystem(hazelSystem, ...)", () => {
		expect(barkWidgetsSystem.name).toBe("bark-widgets")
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

		expect(barkSystem.name).toBe("bark")
	})
})
