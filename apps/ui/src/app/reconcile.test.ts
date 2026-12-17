import { type BrowserState, ProfileId, type Tab, TabId } from "@bark/protocol"
import { describe, expect, it } from "vitest"
import { testBrowser } from "../test-shell.ts"
import { endedSplitDrop, keptPinHover, renameStep, stillRenaming } from "./reconcile.ts"

const pinned = TabId.make("pinned")
const tab = (overrides: Partial<Tab> = {}): Tab => ({
	id: pinned,
	url: "https://a.example/",
	title: "A",
	zone: "Pinned",
	folder: null,
	favicon: null,
	tint: null,
	color: null,
	loading: false,
	canGoBack: false,
	canGoForward: false,
	audible: false,
	muted: false,
	problem: null,
	waking: false,
	asleep: false,
	snapshot: null,
	certificateError: false,
	name: null,
	pin: null,
	away: true,
	...overrides,
})
const dropping: BrowserState = { ...testBrowser, overlay: { _tag: "SplitDrop", tab: pinned, target: null } }

describe("a new state from the shell", () => {
	it("ends a drag whose split drop went, in the same profile only", () => {
		expect(endedSplitDrop(dropping, testBrowser)).toBe(true)
		expect(endedSplitDrop(dropping, dropping)).toBe(false)
		expect(endedSplitDrop(testBrowser, testBrowser)).toBe(false)
		expect(endedSplitDrop(dropping, { ...testBrowser, activeProfileId: ProfileId.make("work") })).toBe(
			false,
		)
	})

	it("keeps the way back to a pinned page while that page is still away from it", () => {
		const away = { ...testBrowser, tabs: [tab()] }
		expect(keptPinHover(pinned, away)).toBe(pinned)
		expect(keptPinHover(pinned, { ...testBrowser, tabs: [tab({ away: false })] })).toBeNull()
		expect(keptPinHover(pinned, { ...away, renamingTab: pinned })).toBeNull()
		expect(keptPinHover(null, away)).toBeNull()
	})

	it("forgets a rename that ended here before the shell heard", () => {
		expect(stillRenaming("a", "a")).toBeNull()
		expect(stillRenaming("a", null)).toBe("a")
	})

	it("starts, keeps or clears the rename being typed", () => {
		expect(renameStep("a", null, null)).toEqual({ _tag: "Started", id: "a" })
		expect(renameStep("a", "a", null)).toEqual({ _tag: "Unchanged" })
		expect(renameStep("a", null, "a")).toEqual({ _tag: "Unchanged" })
		expect(renameStep("b", "a", null)).toEqual({ _tag: "Started", id: "b" })
		expect(renameStep(null, "a", null)).toEqual({ _tag: "Cleared" })
		expect(renameStep(null, null, "a")).toEqual({ _tag: "Cleared" })
		expect(renameStep(null, null, null)).toEqual({ _tag: "Unchanged" })
	})
})
