import { describe, expect, it } from "vitest"
import { backdropOf, DEFAULT_THEME } from "@bark/protocol"
import { createDerivedRunePalette } from "@mapletechlabs/tessera/style"
import {
	barkSystem,
	barkTheme,
	evaluateDerivedPalette,
	resolveExtension,
	resolveForRune,
	resolveRole,
} from "./BarkDesign.ts"
import { themePaint } from "./Styles.ts"
import { barkWidgetsSystem, resolveWidgetColor, resolveWidgetStyle } from "./WidgetDesign.ts"

describe("BarkDesign declarative Tessera style system", () => {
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
