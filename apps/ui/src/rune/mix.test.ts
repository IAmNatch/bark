import { expect, it } from "vitest"
import { backdropOf, PRESET_THEMES } from "@bark/protocol"
import { testBrowser } from "../test-shell.ts"
import { mixOklab, mixSrgb } from "./mix.ts"
import { paintEnvironment, themePaint } from "./Styles.ts"

it("mixes two colours as CSS `color-mix()` does in each space", () => {
	expect(mixSrgb("#ff0000", 0.5, "#0000ff")).toBe("#800080")
	// `color-mix(in oklab, red, blue)` computes to `rgb(140 83 162)`.
	expect(mixOklab("#ff0000", 0.5, "#0000ff")).toBe("#8c53a2")
	expect(mixOklab("#ffffff", 0.5, "#000000")).toBe("#636363")
	expect(mixOklab("#ff0000", 1, "#0000ff")).toBe("#ff0000")
	expect(mixOklab("#ff0000", 0, "#0000ff")).toBe("#0000ff")
})

it("paints the plus menu's card as the web's `--new-menu-surface` in every theme and scheme", () => {
	// The pixel Chromium draws for the fixture's theme: `color-mix(in oklab, #87542c 16%, #120707)`.
	expect(themePaint(paintEnvironment(testBrowser))["new-menu"]).toBe("#22110d")
	for (const theme of PRESET_THEMES)
		for (const scheme of ["Light", "Dark"] as const) {
			const paint = themePaint({ backdrop: backdropOf(theme, scheme), page: null })
			const card = paint["new-menu"] ?? ""
			expect(card).toMatch(/^#[0-9a-f]{6}$/)
			// 16% of any accent over `#120707` stays far darker than the text drawn on it.
			for (const at of [1, 3, 5]) expect(Number.parseInt(card.slice(at, at + 2), 16)).toBeLessThan(96)
			expect(paint["new-menu-hover"]).toBe(mixSrgb(paint.focus ?? "", 0.18, "#392c28"))
		}
})
