import { describe, expect, it } from "vitest"
import { macDownloads } from "./downloads.ts"
import { VERSION } from "./release.ts"

describe("macDownloads", () => {
	it("names the Apple silicon disk image in this version's release", () => {
		const base = `https://github.com/Makisuo/bark-releases/releases/download/v${VERSION}`
		expect(macDownloads("Versioned").primary.href).toBe(`${base}/Bark-${VERSION}-arm64.dmg`)
	})

	it("links to the latest release by the stable name the Release workflow uploads", () => {
		const latest = "https://github.com/Makisuo/bark-releases/releases/latest/download"
		expect(macDownloads("Stable").primary.href).toBe(`${latest}/Bark-mac-arm64.dmg`)
	})
})
