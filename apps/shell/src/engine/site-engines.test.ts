import { describe, expect, it } from "vitest"
import { defaultEngineOf, engineOf, savedSiteEngines, toggledEngine } from "./site-engines.ts"

describe("Site engines", () => {
	it("opens sites in Chromium unless their DRM needs FairPlay", () => {
		expect(defaultEngineOf("https://example.com")).toBe("Chromium")
		expect(defaultEngineOf("https://www.netflix.com")).toBe("WebKit")
		expect(defaultEngineOf("https://tv.apple.com")).toBe("WebKit")
		expect(defaultEngineOf("https://apple.com")).toBe("Chromium")
		expect(defaultEngineOf("https://notnetflix.com")).toBe("Chromium")
		expect(defaultEngineOf("not a url")).toBe("Chromium")
	})

	it("keeps a choice away from the default and forgets one back to it", () => {
		const webKit = toggledEngine(new Map(), "https://example.com")
		expect(engineOf(webKit, "https://example.com")).toBe("WebKit")
		expect(toggledEngine(webKit, "https://example.com").size).toBe(0)
		const chromium = toggledEngine(new Map(), "https://www.netflix.com")
		expect(engineOf(chromium, "https://www.netflix.com")).toBe("Chromium")
		expect(engineOf(chromium, "https://netflix.com")).toBe("Chromium")
		expect(engineOf(chromium, "http://netflix.com:8080")).toBe("Chromium")
	})

	it("reads back what it writes and starts empty from anything else", () => {
		const choices = toggledEngine(new Map(), "https://example.com")
		expect(savedSiteEngines.read(savedSiteEngines.write(choices))).toEqual(choices)
		expect(savedSiteEngines.read(undefined).size).toBe(0)
		expect(savedSiteEngines.read('{"sites":{"https://a.com":"Gecko"}}').size).toBe(0)
		expect(savedSiteEngines.readable("{")).toBe("Unreadable")
	})
})
