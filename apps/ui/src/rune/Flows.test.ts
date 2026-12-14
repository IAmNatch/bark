import { backdropOf, DEFAULT_THEME_ID } from "@bark/protocol"
import { expect, it } from "vitest"
import { runeFlow } from "./flow.ts"
import { waitFor } from "./wait-for.ts"

it("switches profiles from Settings and restores the active tab and theme of each", () =>
	runeFlow(
		async ({ browser, action, click, control, capture }) => {
			const first = browser.state()
			action("NewProfile")
			await waitFor(() => expect(browser.state().activeProfileId).not.toBe(first.activeProfileId))
			const second = browser.state()
			expect(second.activeTabId).not.toBe(first.activeTabId)
			expect(second.themeId).not.toBe(first.themeId)
			action("ShowSettings")
			await click("Profiles")
			for (const expected of [first, second]) {
				await click("Switch")
				await waitFor(() =>
					expect(browser.state()).toMatchObject({
						activeProfileId: expected.activeProfileId,
						activeTabId: expected.activeTabId,
						themeId: expected.themeId,
					}),
				)
				const profile = expected.profiles.find((p) => p.id === expected.activeProfileId)!
				await control("Profiles, current profile " + profile.name)
				capture(expected === first ? "original-profile" : "new-profile")
			}
		},
		{ pins: 2 },
	))

it("switches presets, edits a custom theme and restores its colors after switching back", () =>
	runeFlow(async ({ browser, action, click, fill, control, shell, overlay, capture }) => {
		const theme = () => browser.state().themes.find((t) => t.id === browser.state().themeId)!
		action("EditTheme")
		await click("Graphite")
		await waitFor(() => expect(theme().name).toBe("Graphite"))
		const preset = theme()
		await click("Dark")
		await waitFor(() => expect(theme().origin).toBe("Custom"))
		const custom = theme()
		await waitFor(() =>
			expect([...shell.nodes.values()].some((n) => n.attrs.scheme === "dark")).toBe(true),
		)
		await fill("Intensity", "37")
		await waitFor(() => expect(backdropOf(theme(), "Light").intensity).toBeCloseTo(0.37))
		expect(theme().id).toBe(custom.id)
		const edited = backdropOf(theme(), "Light")
		expect(browser.state().themes.find((t) => t.id === preset.id)).toEqual(preset)
		await click("Bark")
		await waitFor(() => expect(browser.state().themeId).toBe(DEFAULT_THEME_ID))
		await control("Edit Theme: Bark")
		await click("More themes")
		await click(custom.name)
		await waitFor(() => expect(theme().id).toBe(custom.id))
		expect(backdropOf(theme(), "Light")).toEqual(edited)
		expect(edited.scheme).toBe("Dark")
		await control("Edit Theme: " + custom.name)
		const dark = await control("Dark")
		expect(overlay.nodes.get(dark)?.attrs.class?.split(" ")).toContain("selected")
		capture("custom-theme")
		await click("Delete " + custom.name)
		await waitFor(() => expect(browser.state().themeId).toBe(DEFAULT_THEME_ID))
		expect(browser.state().themes.some((t) => t.id === custom.id)).toBe(false)
		await control("Edit Theme: Bark")
	}))

it("changes theme modes without duplicating a custom theme", () =>
	runeFlow(async ({ browser, action, click, shell, capture }) => {
		action("EditTheme")
		const count = browser.state().themes.length
		for (const mode of ["Dark", "Light", "Auto"] as const) {
			await click(mode === "Auto" ? "Auto: follow the system" : mode)
			await waitFor(() => {
				const state = browser.state()
				const theme = state.themes.find((t) => t.id === state.themeId)!
				expect(state.themes).toHaveLength(count + 1)
				expect(theme.origin).toBe("Custom")
				expect(theme.look).toMatchObject(
					mode === "Auto" ? { _tag: "Adaptive" } : { _tag: "Fixed", backdrop: { scheme: mode } },
				)
				const scheme = mode === "Auto" ? state.appearance : mode
				expect([...shell.nodes.values()].find((n) => n.attrs.scheme)?.attrs.scheme).toBe(
					scheme.toLowerCase(),
				)
			})
			capture("theme-" + mode.toLowerCase())
		}
	}))

// The same flow with one engine, and with Chromium's pages beside WebKit's as the Rune host runs them.
it.each(["Memory", "Hybrid"] as const)(
	"opens a URL from the palette and returns to the previous tab through the sidebar (%s)",
	(engines) =>
		runeFlow(
			async ({ browser, action, fill, press, clickShell }) => {
				const first = browser.state().activeTabId
				expect(first).not.toBeNull()
				action("NewTab")
				await fill("Search or enter URL", "https://example.net/hello")
				await press("https://example.net/hello", "Enter")
				await waitFor(() => {
					const state = browser.state()
					expect(state.tabs.find((t) => t.id === state.activeTabId)?.url).toBe(
						"https://example.net/hello",
					)
					expect(state.overlay).toBeNull()
				})
				await clickShell("example.org")
				await waitFor(() => expect(browser.state().activeTabId).toBe(first))
			},
			{ pins: 1, ...(engines === "Hybrid" && { engines: ["Chromium", "WebKit"] as const }) },
		),
)
