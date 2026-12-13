import { describe, expect, it } from "vitest"
import type { EngineCapability } from "@bark/engine"
import { EngineId } from "@bark/protocol"
import { defaultEngineOf, engineOf, savedSiteEngines, withSiteEngine } from "./site-engines.ts"

const engine = (id: string, capabilities: ReadonlyArray<EngineCapability> = []) => ({
	id: EngineId.make(id),
	capabilities: new Set(capabilities),
})
const chromium = engine("Chromium", ["Widevine"])
const webKit = engine("WebKit", ["FairPlay"])
const third = engine("Third")
const engines = [chromium, webKit, third]

describe("Site engines", () => {
	it("opens DRM sites in an engine with FairPlay and the rest in the primary", () => {
		expect(defaultEngineOf(engines, "https://www.netflix.com")).toBe("WebKit")
		expect(defaultEngineOf(engines, "https://tv.apple.com")).toBe("WebKit")
		expect(defaultEngineOf(engines, "https://example.com")).toBe("Chromium")
		// With no engine that plays FairPlay, a DRM site stays in the primary.
		expect(defaultEngineOf([chromium], "https://www.netflix.com")).toBe("Chromium")
	})

	it("sets a site to any engine by host, forgetting a choice of the default", () => {
		const onThird = withSiteEngine(new Map(), engines, "https://example.com", third.id)
		expect(engineOf(onThird, engines, "https://www.example.com")).toBe("Third")
		expect(withSiteEngine(onThird, engines, "https://example.com", chromium.id).size).toBe(0)
		const streaming = withSiteEngine(new Map(), engines, "https://www.netflix.com", chromium.id)
		expect(engineOf(streaming, engines, "https://netflix.com")).toBe("Chromium")
		expect(engineOf(streaming, engines, "http://netflix.com:8080")).toBe("Chromium")
	})

	it("keeps choices in its file, an engine not registered now among them", () => {
		const choices = withSiteEngine(new Map(), engines, "https://example.com", webKit.id)
		expect(savedSiteEngines.read(savedSiteEngines.write(choices))).toEqual(choices)
		expect(savedSiteEngines.read(undefined).size).toBe(0)
		expect(savedSiteEngines.read('{"sites":{"a.com":"Gecko"}}').get("a.com")).toBe("Gecko")
		expect(engineOf(savedSiteEngines.read('{"sites":{"a.com":"Gecko"}}'), engines, "https://a.com")).toBe(
			"Gecko",
		)
		expect(savedSiteEngines.readable("{")).toBe("Unreadable")
	})
})
