import { describe, expect, it } from "vitest"
import { bothEngines, defaultEngineOf, engineOf, savedSiteEngines, toggledEngine } from "./site-engines.ts"

describe("Site engines", () => {
	it("opens sites in Chromium unless their DRM needs FairPlay", () => {
		expect(defaultEngineOf("https://example.com")).toBe("Chromium")
		expect(defaultEngineOf("https://www.netflix.com")).toBe("WebKit")
		expect(defaultEngineOf("https://tv.apple.com")).toBe("WebKit")
		expect(defaultEngineOf("https://open.spotify.com")).toBe("WebKit")
		expect(defaultEngineOf("https://listen.tidal.com")).toBe("WebKit")
		expect(defaultEngineOf("https://www.crunchyroll.com")).toBe("WebKit")
		expect(defaultEngineOf("https://apple.com")).toBe("Chromium")
		expect(defaultEngineOf("https://notnetflix.com")).toBe("Chromium")
		expect(defaultEngineOf("not a url")).toBe("Chromium")
	})

	it("keeps a choice away from the default and forgets one back to it", () => {
		const webKit = toggledEngine(new Map(), "https://example.com")
		expect(engineOf(webKit, "https://example.com", bothEngines)).toBe("WebKit")
		expect(toggledEngine(webKit, "https://example.com").size).toBe(0)
		const chromium = toggledEngine(new Map(), "https://www.netflix.com")
		expect(engineOf(chromium, "https://www.netflix.com", bothEngines)).toBe("Chromium")
		expect(engineOf(chromium, "https://netflix.com", bothEngines)).toBe("Chromium")
		expect(engineOf(chromium, "http://netflix.com:8080", bothEngines)).toBe("Chromium")
	})

	it("opens a site whose rule names an engine the platform lacks in the engine it has", () => {
		const webKit = toggledEngine(new Map(), "https://example.com")
		// A Chromium-only platform (Windows): a chosen WebKit site and a DRM site both open in Chromium.
		expect(engineOf(webKit, "https://example.com", ["Chromium"])).toBe("Chromium")
		expect(engineOf(new Map(), "https://www.netflix.com", ["Chromium"])).toBe("Chromium")
		// A WebKit-only platform: every site opens in WebKit, whatever its rule says.
		const chromium = toggledEngine(new Map(), "https://www.netflix.com")
		expect(engineOf(chromium, "https://www.netflix.com", ["WebKit"])).toBe("WebKit")
		expect(engineOf(new Map(), "https://example.com", ["WebKit"])).toBe("WebKit")
	})

	it("reads back what it writes and starts empty from anything else", () => {
		const choices = toggledEngine(new Map(), "https://example.com")
		expect(savedSiteEngines.read(savedSiteEngines.write(choices))).toEqual(choices)
		expect(savedSiteEngines.read(undefined).size).toBe(0)
		expect(savedSiteEngines.read('{"sites":{"https://a.com":"Gecko"}}').size).toBe(0)
		expect(savedSiteEngines.readable("{")).toBe("Unreadable")
	})
})
