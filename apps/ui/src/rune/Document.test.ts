import { expect, it, vi } from "vitest"
import { PALETTE_EXIT_MS } from "../overlay-exit.ts"
import { testBrowser } from "../test-shell.ts"
import { documentFixture, littleState } from "./fixture.ts"

it("routes the same Rune element keys to the owning Little Arc and ignores disabled navigation", async () => {
	const first = documentFixture("view=little&id=first", littleState)
	const second = documentFixture("view=little&id=second", littleState)
	try {
		await vi.waitFor(() => {
			expect(first.doc.find("Back")).toBeDefined()
			expect(second.doc.find("Back")).toBeDefined()
		})
		const back = second.doc.find("Back")!
		expect(first.doc.find("Back")).toEqual(back)
		expect(second.doc.input({ kind: "click", id: second.doc.find("Forward")! })).toBe(false)
		second.doc.input({ kind: "click", id: back })
		first.doc.input({ kind: "click", id: first.doc.find("little-arc-open")! })
		await vi.waitFor(() => {
			expect(first.commands).toEqual([{ _tag: "OpenLittleArcInWindow", id: "first" }])
			expect(second.commands).toEqual([{ _tag: "NavigateLittleArc", id: "second", navigation: "Back" }])
		})
		second.state({ ...littleState, littleArcs: littleState.littleArcs.slice(0, 1) })
		await vi.waitFor(() => expect(second.doc.find("Back")).toBeUndefined())
		expect(second.doc.input({ kind: "click", id: back })).toBe(false)
	} finally {
		first.doc.dispose()
		second.doc.dispose()
	}
})

it("accepts native edits, hides a dismissed palette and routes subsequent keyboard input only to the menu", async () => {
	const { doc, state, commands } = documentFixture("view=overlay", {
		...testBrowser,
		overlay: { _tag: "Palette", mode: "NewTab" },
	})
	try {
		const name = "Search or enter URL"
		await vi.waitFor(() => expect(doc.find(name)).toBeDefined())
		const field = doc.find(name)!
		doc.input({ id: field, kind: "input", value: "example.org" })
		await vi.waitFor(() => expect(doc.find("example.org")).toEqual(field))
		doc.input({ id: field, kind: "input", value: "exam" })
		await vi.waitFor(() => expect(doc.find("exam")).toEqual(field))
		state({
			...testBrowser,
			overlay: { _tag: "NewMenu", anchor: { x: 220, y: 600, width: 28, height: 28 } },
		})
		await vi.waitFor(() => expect(doc.find("new-menu")).toBeDefined())
		expect(doc.input({ id: field, kind: "keydown", value: "Enter" })).toBe(false)
		doc.input({ id: 0, kind: "keydown", value: "ArrowUp" })
		await vi.waitFor(() => expect(doc.find("highlighted")).toBeDefined())
		doc.input({ id: 0, kind: "keydown", value: "Enter" })
		await vi.waitFor(() =>
			expect(commands.filter((command) => command._tag !== "FinishedOverlayExit")).toEqual([
				{ _tag: "RunAction", id: "NewTab" },
			]),
		)
	} finally {
		doc.dispose()
	}
})

it("replays repeated Little Arc confirmations and returns to the current page title", async () => {
	const { doc, state } = documentFixture("view=little&id=first", littleState)
	const copy = (id: number) =>
		state({
			...littleState,
			littleArcs: littleState.littleArcs.map((page) => ({ ...page, toast: { id, kind: "CopiedUrl" } })),
		})
	try {
		await vi.waitFor(() => expect(doc.find("little-arc-page")).toBeDefined())
		copy(1)
		await vi.waitFor(() => expect(doc.find("little-arc-toast")).toBeDefined())
		const first = doc.find("little-arc-toast")
		expect(doc.find("little-arc-page")).toBeUndefined()
		expect(doc.find("spark")).toBeDefined()
		copy(2)
		await vi.waitFor(() => {
			expect(doc.find("little-arc-toast")).toBeDefined()
			expect(doc.find("little-arc-toast")).not.toBe(first)
		})
		state(littleState)
		await vi.waitFor(() => expect(doc.find("little-arc-page")).toBeDefined())
		expect(doc.find("little-arc-toast")).toBeUndefined()
		expect(doc.find("spark")).toBeUndefined()
	} finally {
		doc.dispose()
	}
})

it("waits for the Rune cover and preserves the privacy decision when skipping the build", async () => {
	const { doc, commands, state } = documentFixture("view=overlay", {
		...testBrowser,
		arcImport: { _tag: "NotFound" },
		chromiumImport: { _tag: "Ready", profiles: [] },
		overlay: { _tag: "Intro", onboarding: true },
	})
	try {
		await vi.waitFor(() => expect(doc.introPhase()).toBe("Covering"))
		doc.coverDrawn()
		await vi.waitFor(() => expect(doc.introPhase()).toBe("Building"))
		const key = (value: string) => doc.input({ kind: "keydown", value, id: 0 })
		key("Escape")
		await vi.waitFor(() => expect(doc.find("Get Started")).toBeDefined())
		const privacy = doc.find("Share anonymous usage")!
		doc.input({ id: privacy, kind: "click" })
		key("Enter")
		await vi.waitFor(() => expect(doc.find("Midnight")).toBeDefined())
		expect(commands).toContainEqual({ _tag: "SetUsageSharing", enabled: false })
		expect(doc.input({ id: privacy, kind: "click" })).toBe(false)
		doc.input({ id: doc.find("Start Browsing")!, kind: "click" })
		await vi.waitFor(() => expect(doc.introPhase()).toBe("Returning"))
		await vi.waitFor(() => expect(commands).toContainEqual({ _tag: "CloseOverlay" }))
		state(testBrowser)
		await vi.waitFor(() => expect(doc.introPhase()).toBe("Opening"))
		await vi.waitFor(() => expect(doc.introPhase()).toBe(""), { timeout: 2000 })
	} finally {
		doc.dispose()
	}
})

it("imports only the Chromium data selected in native onboarding and can continue during import", async () => {
	const initial = {
		...testBrowser,
		overlay: { _tag: "Intro" as const, onboarding: true },
		arcImport: { _tag: "NotFound" as const },
		chromiumImport: {
			_tag: "Ready" as const,
			profiles: [
				{
					id: "work",
					name: "Work",
					browser: "Chrome" as const,
					bookmarks: 3,
					bookmarksProblem: null,
					history: true,
				},
			],
		},
	}
	const { doc, commands, state } = documentFixture("view=overlay", initial)
	const click = async (name: string) => {
		await vi.waitFor(() => expect(doc.find(name), name).toBeDefined())
		doc.input({ kind: "click", id: doc.find(name)! })
	}
	try {
		await vi.waitFor(() => expect(doc.introPhase()).toBe("Covering"))
		doc.input({ kind: "keydown", value: "Escape", id: 0 })
		await click("Get Started")
		await click("History")
		await click("Import 3 Bookmarks")
		await vi.waitFor(() =>
			expect(commands).toContainEqual({
				_tag: "ImportFromChromium",
				selection: { profileId: "work", bookmarks: true, history: false },
			}),
		)
		state({ ...initial, chromiumImport: { _tag: "Importing", step: "Bookmarks" } })
		await click("Continue")
		await vi.waitFor(() => expect(doc.find("Midnight")).toBeDefined())
		expect(commands.filter((c) => c._tag === "ImportFromChromium")).toHaveLength(1)
	} finally {
		doc.dispose()
	}
})

it("releases Peek input once and restores it when a palette interrupts its exit", async () => {
	const { doc, state, controls } = documentFixture("view=overlay", {
		...testBrowser,
		overlay: { _tag: "Peek" },
		peek: {
			url: "https://example.org",
			title: "Preview",
			loading: false,
			frame: { x: 120, y: 80, width: 900, height: 600 },
		},
	})
	try {
		await vi.waitFor(() => expect(doc.find("peek-card")).toBeDefined())
		state(testBrowser)
		state(testBrowser)
		state({ ...testBrowser, overlay: { _tag: "Palette", mode: "NewTab" } })
		await vi.waitFor(() => expect(doc.find("Search or enter URL")).toBeDefined())
		state(testBrowser)
		state({
			...testBrowser,
			overlay: { _tag: "NewMenu", anchor: { x: 10, y: 30, width: 20, height: 20 } },
		})
		await vi.waitFor(() => expect(doc.find("new-menu")).toBeDefined())
		const hitTest = { op: "control", id: 3, action: "hitTest" }
		expect(controls.filter((line) => line.includes('"hitTest"')).map((line) => JSON.parse(line))).toEqual(
			[
				{ ...hitTest, data: "capture" },
				{ ...hitTest, data: "pass" },
				{ ...hitTest, data: "capture" },
				{ ...hitTest, data: "pass", duration: PALETTE_EXIT_MS / 1000 },
				{ ...hitTest, data: "capture" },
			],
		)
	} finally {
		doc.dispose()
	}
})
