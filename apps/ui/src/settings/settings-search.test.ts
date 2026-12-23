import { SettingsSection } from "@bark/protocol"
import { describe, expect, it } from "vitest"
import { testBrowser } from "../test-shell.ts"
import { settingsMatching } from "./settings-search.ts"

const find = (query: string, browser = testBrowser) =>
	settingsMatching(query, SettingsSection.literals, browser).map(
		({ section, title }) => `${section}: ${title}`,
	)

describe("settingsMatching", () => {
	it("finds a setting by the start of its words, so arc is not in search", () => {
		expect(find("arc")).toEqual([
			"General: Archive inactive tabs after",
			"General: Archive Little Arcs after",
			"General: Import from Arc",
		])
		expect(find("BLOCK ad")).toEqual(["Privacy: Block ads and trackers"])
	})

	it("finds what goes by another name, after those the words name", () => {
		expect(find("cookies")).toEqual(["Privacy: Clear browsing data"])
		expect(find("keyboard")).toEqual([
			"About: Keyboard shortcuts",
			"Shortcuts: Shortcuts",
			"Shortcuts: Reset all shortcuts",
		])
	})

	it("finds nothing for blanks, nor what this Bark does not show", () => {
		expect(find("  ")).toEqual([])
		expect(find("quitting")).toEqual(["General: Ask before quitting"])
		expect(find("quitting", { ...testBrowser, unsupported: ["QuitConfirmation"] })).toEqual([])
	})
})
