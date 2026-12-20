import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import type { ContentRules } from "@bark/engine"
import { productVersion, webKitEngine, webKitFeatures } from "./engine.ts"

const rulesOf = (blocked: ReadonlyArray<string>, provisional = false): ContentRules => ({
	blocked,
	allowed: [],
	exceptions: [],
	paused: {},
	pageScript: "",
	isolatedScript: "",
	...(provisional && { provisional: true }),
})

const roots: string[] = []
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe("WebKit's content rules", () => {
	it("keeps the provisional lists at launch for the next launch, and removes what no rules use", () => {
		const root = mkdtempSync(join(tmpdir(), "bark-webkit-rules-"))
		roots.push(root)
		const folder = join(root, "content-blocking", "webkit")
		const hooks = webKitEngine()
		const sent = (rules: ContentRules) => {
			const said = hooks.contentRules?.(rules, root) ?? {}
			// SAFETY: the WebKit hook gives each list's identifier and file (`webKitContentRules`).
			const lists = said["lists"] as ReadonlyArray<{ readonly id: string }>
			// SAFETY: as above, the identifiers WebKit is to keep.
			return { lists: lists.map(({ id }) => id), keep: said["keep"] as ReadonlyArray<string>, said }
		}
		// The bundled list's rules at launch, then all the lists' once their copies are read.
		const bundled = sent(rulesOf(["ads.example"], true))
		expect(bundled.said).toMatchObject({ prune: false })
		writeFileSync(join(folder, "bark-blocking-old.json"), "[]")
		const all = sent(rulesOf(["ads.example", "tracker.example"]))
		expect(all.said).toMatchObject({ prune: true })
		expect(all.keep).toEqual(bundled.lists)
		const files = readdirSync(folder).sort()
		expect(files).toEqual([...bundled.lists, ...all.lists].map((id) => `${id}.json`).sort())
		expect(existsSync(join(folder, "bark-blocking-old.json"))).toBe(false)
	})
})

describe("webKitFeatures", () => {
	const darkens = (macOS: string | undefined) => webKitFeatures(macOS)?.includes("AutoDarkMode")

	it("offers Adaptive Dark Mode from macOS 27.3 on, as WebKit marks its preference", () => {
		expect([
			darkens("27.3"),
			darkens("27.3.1"),
			darkens("27.10"),
			darkens("28.0"),
			darkens("28"),
		]).toEqual([true, true, true, true, true])
		expect([darkens("27.2.9"), darkens("27"), darkens("26.7.3"), darkens(undefined)]).toEqual([
			false,
			false,
			false,
			false,
		])
	})

	it("reads the version a SystemVersion.plist names", () => {
		const plist = `<dict>\n\t<key>ProductName</key>\n\t<string>macOS</string>\n\t<key>ProductVersion</key>\n\t<string>27.3</string>\n</dict>`
		expect(productVersion(plist)).toBe("27.3")
		expect(productVersion("<dict></dict>")).toBeUndefined()
	})
})
