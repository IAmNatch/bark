import { describe, expect, it } from "vitest"
import { type Backdrop, backdropOf, hslOfHex, PRESET_THEMES } from "@bark/protocol"
import { blendedColors, lightnessOf, MENU_STEP, menuSurfaceOf, sidebarColors } from "../theme.ts"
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

describe("the plus menu's card against the sidebar", () => {
	// Light, dark, saturated, the purple the menu once vanished into, and sidebars near black.
	const backdrops: ReadonlyArray<Backdrop> = [
		{ colors: ["#f8e2cf", "#c8caff"], intensity: 0.8, grain: 0.3, scheme: "Light" },
		{ colors: ["#ff2d55", "#ffd60a"], intensity: 1, grain: 0, scheme: "Light" },
		{ colors: ["#1c1c1e"], intensity: 1, grain: 0, scheme: "Dark" },
		{ colors: ["#3a1d8f", "#8f1d6b", "#1d6b8f"], intensity: 1, grain: 0, scheme: "Dark" },
		{ colors: ["#251d40", "#2b2150"], intensity: 1, grain: 0.2, scheme: "Dark" },
		{ colors: ["#6b4bd6"], intensity: 0.7, grain: 0, scheme: "Dark" },
		{ colors: ["#141414"], intensity: 1, grain: 0, scheme: "Dark" },
		{ colors: ["#0f0c16", "#120d0d"], intensity: 1, grain: 0, scheme: "Dark" },
		...PRESET_THEMES.flatMap((theme) => [backdropOf(theme, "Light"), backdropOf(theme, "Dark")]),
	]

	it(`is at least ${MENU_STEP} darker in OKLCH lightness than every colour of the sidebar`, () => {
		for (const backdrop of backdrops)
			for (const opacity of [1, 0.6]) {
				const paint = themePaint({ backdrop, page: null, opacity })
				const card = paint["new-menu"] ?? ""
				expect(card).toMatch(/^#[0-9a-f]{6}$/)
				const sidebar = sidebarColors(blendedColors(backdrop), backdrop.scheme, opacity)
				const darkest = Math.min(...sidebar.map(lightnessOf))
				// Only black is darker than a sidebar within a step of it.
				if (darkest < MENU_STEP) expect(card).toBe("#000000")
				else expect(lightnessOf(card)).toBeLessThanOrEqual(darkest - MENU_STEP)
				// A row under the pointer still shows on the card.
				expect(lightnessOf(paint["new-menu-hover"] ?? "")).toBeGreaterThan(lightnessOf(card))
			}
	})

	it("darkens the purple sidebar's card, keeping its hue, and leaves one already dark alone", () => {
		const purple = sidebarColors(["#251d40"], "Dark", 1)
		const card = menuSurfaceOf("#241a22", purple)
		expect(lightnessOf("#241a22")).toBeGreaterThan(lightnessOf("#251d40") - MENU_STEP)
		expect(lightnessOf(card)).toBeLessThanOrEqual(lightnessOf("#251d40") - MENU_STEP)
		expect(Math.abs(hslOfHex(card).h - hslOfHex("#241a22").h)).toBeLessThan(25)
		expect(menuSurfaceOf("#0a0506", purple)).toBe("#0a0506")
		expect(menuSurfaceOf("#22110d", ["#000000"])).toBe("#000000")
	})
})
