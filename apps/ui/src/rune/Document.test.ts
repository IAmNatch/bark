import { ArchivedTabId } from "@bark/protocol"
import type { Patch } from "./Host.ts"
import { expect, it, vi } from "vitest"
import { PALETTE_EXIT_MS } from "../overlay-exit.ts"
import { testBrowser } from "../test-shell.ts"
import { documentFixture, littleState, sidebar } from "./fixture.ts"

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
		await vi.waitFor(() => expect(doc.find("Dusk")).toBeDefined())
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
		await vi.waitFor(() => expect(doc.find("Dusk")).toBeDefined())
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

function projected(patches: readonly string[]) {
	const items = new Map<number, Patch["put"][number]>()
	for (const line of patches) {
		const patch: Patch = JSON.parse(line)
		for (const id of patch.drop) items.delete(id)
		for (const item of patch.put) items.set(item.id, item)
	}
	return items
}

it("keeps the palette query focused while a visible completion is accepted and cleared", async () => {
	const { doc, patches } = documentFixture("view=overlay", {
		...sidebar(3),
		overlay: { _tag: "Palette", mode: "NewTab" },
	})
	try {
		await vi.waitFor(() => expect(doc.find("Search or enter URL")).toBeDefined())
		const field = doc.find("Search or enter URL")!
		expect(projected(patches).get(field)?.attrs).toMatchObject({ navigate: "1", autofocus: "1" })
		expect(projected(patches).get(field)?.attrs.completion).toBeUndefined()
		doc.input({ id: field, kind: "input", value: "exam" })
		await vi.waitFor(() => expect(doc.find("palette-rest")).toBeDefined())
		const items = projected(patches)
		expect(items.get(field)?.attrs.completion).toBe("ple.org")
		expect(items.get(doc.find("palette-completion")!)?.attrs).toMatchObject({ absolute: "1", inert: "1" })
		doc.input({ id: field, kind: "keydown", value: "Tab" })
		await vi.waitFor(() => expect(projected(patches).get(field)?.attrs.value).toBe("example.org"))
		expect(doc.find("palette-completion")).toBeUndefined()
		expect(projected(patches).get(field)?.attrs.completion).toBeUndefined()
	} finally {
		doc.dispose()
	}
})

it("moves the Archive highlight from the focused search field and restores that row", async () => {
	const { doc, patches, commands } = documentFixture("view=overlay", {
		...testBrowser,
		archive: {
			...testBrowser.archive,
			tabs: ["first", "second"].map((title) => ({
				title,
				id: ArchivedTabId.make(title),
				url: "https://example.org/" + title,
				favicon: null,
				archivedAt: 0,
				reason: "Archived",
			})),
		},
		overlay: { _tag: "Archive" },
	})
	try {
		await vi.waitFor(() => expect(doc.find("Search the Archive")).toBeDefined())
		const field = doc.find("Search the Archive")!
		expect(projected(patches).get(field)?.attrs).toMatchObject({ navigate: "1", autofocus: "1" })
		doc.input({ id: field, kind: "keydown", value: "ArrowDown" })
		doc.input({ id: field, kind: "keydown", value: "Enter" })
		await vi.waitFor(() => expect(commands).toContainEqual({ _tag: "RestoreArchivedTab", id: "second" }))
	} finally {
		doc.dispose()
	}
})

it("keeps Little Arc actions while narrow and brings the address and shortcut back when resized", async () => {
	const { doc, patches } = documentFixture("view=little&id=first", littleState)
	try {
		await vi.waitFor(() => expect(doc.find("little-arc-address")).toBeDefined())
		doc.resize({ width: 420, height: 520 })
		await vi.waitFor(() => expect(doc.find("little-arc-address")).toBeUndefined())
		expect(doc.find("little-arc-keys")).toBeUndefined()
		expect(doc.find("little-arc-open")).toBeDefined()
		expect(projected(patches).get(doc.find("little-arc-site")!)?.attrs.clip).toBe("1")
		doc.resize({ width: 900, height: 520 })
		await vi.waitFor(() => expect(doc.find("little-arc-address")).toBeDefined())
		expect(doc.find("little-arc-keys")).toBeDefined()
	} finally {
		doc.dispose()
	}
})

it("shows one app icon check and moves it with the chosen artwork", async () => {
	const initial = { ...testBrowser, overlay: { _tag: "Settings", section: "Appearance" } as const }
	const { doc, patches, state, commands } = documentFixture("view=overlay", initial)
	const selected = () => {
		const items = projected(patches)
		const checks = [...items.values()].filter((item) => item.attrs.class === "settings-app-icon-check")
		expect(checks).toHaveLength(1)
		const picture = [...items.values()].find((item) => item.children.includes(checks[0]!.id))!
		return picture.children.map((id) => items.get(id)?.attrs.src).find(Boolean)
	}
	try {
		await vi.waitFor(() => expect(doc.find("Gold")).toBeDefined())
		const swatches = [...projected(patches).values()].filter(
			(item) => item.attrs.class === "settings-theme-swatch",
		)
		expect(swatches.length).toBeGreaterThan(0)
		for (const { attrs } of swatches) {
			expect(attrs.fill).toBeDefined()
			expect(attrs.end).toBeDefined()
		}
		expect(selected()).toBe("./app-icons/Default.webp")
		doc.input({ id: doc.find("Gold")!, kind: "click" })
		await vi.waitFor(() => expect(commands).toContainEqual({ _tag: "SetAppIcon", icon: "Gold" }))
		state({ ...initial, appIcon: "Gold" })
		await vi.waitFor(() => expect(selected()).toBe("./app-icons/Gold.webp"))
		expect(projected(patches).get(doc.find("settings-app-icon-hero")!)?.attrs).toMatchObject({
			width: "64",
			height: "64",
			src: "./app-icons/Gold.webp",
		})
	} finally {
		doc.dispose()
	}
})

it("expands the download preview without moving its bottom edge or losing the close action", async () => {
	const open = { _tag: "Downloads", expanded: false, anchor: null } as const
	const { doc, patches, state, commands } = documentFixture("view=overlay", {
		...testBrowser,
		overlay: open,
	})
	const card = () => projected(patches).get(doc.find("dl-card")!)!.attrs
	try {
		await vi.waitFor(() => expect(doc.find("dl-show-all")).toBeDefined())
		const preview = card()
		doc.input({ kind: "click", id: doc.find("dl-show-all")! })
		await vi.waitFor(() =>
			expect(commands).toContainEqual({ _tag: "OpenDownloads", anchor: null, expanded: true }),
		)
		state({ ...testBrowser, overlay: { ...open, expanded: true } })
		await vi.waitFor(() => expect(doc.find("dl-header")).toBeDefined())
		expect(Number(card().width)).toBeGreaterThan(Number(preview.width))
		expect(Number(card().top) + Number(card().height)).toBe(Number(preview.top) + Number(preview.height))
		doc.input({ kind: "click", id: doc.find("Close")! })
		await vi.waitFor(() => expect(commands).toContainEqual({ _tag: "CloseOverlay" }))
	} finally {
		doc.dispose()
	}
})

it.each(["meta", "ctrl"])(
	"routes %s + Enter from the native Feedback editor exactly once",
	async (modifier) => {
		const { doc, commands } = documentFixture("view=overlay", {
			...testBrowser,
			overlay: { _tag: "Feedback", sending: false, failed: false },
		})
		try {
			await vi.waitFor(() => expect(doc.find("feedback-details")).toBeDefined())
			doc.input({ id: doc.find("feedback-field")!, kind: "input", value: "Sidebar width" })
			await vi.waitFor(() => expect(doc.find("Sidebar width")).toBeDefined())
			const id = doc.find("feedback-details")!
			doc.input({ id, kind: "keydown", value: "Enter" })
			expect(commands).toHaveLength(0)
			doc.input({ id, kind: "keydown", value: "Enter", [modifier]: true })
			await vi.waitFor(() =>
				expect(commands).toEqual([
					expect.objectContaining({ _tag: "SubmitFeedback", title: "Sidebar width" }),
				]),
			)
		} finally {
			doc.dispose()
		}
	},
)

it("anchors Site Controls at the trigger and keeps the footer outside the scroll viewport", async () => {
	const { doc, patches } = documentFixture("view=overlay", {
		...sidebar(1),
		site: {
			origin: "https://example.org",
			muted: false,
			zoom: 100,
			boost: null,
			boostHost: "example.org",
			permissions: {
				Camera: "Ask",
				Microphone: "Ask",
				Location: "Ask",
				Notifications: "Ask",
				Apps: "Ask",
			},
		},
		supportsExtensions: false,
		overlay: { _tag: "SiteControls", anchor: { x: 425, y: 43, width: 28, height: 28 } },
	})
	try {
		doc.resize({ width: 500, height: 480 })
		await vi.waitFor(() => expect(doc.find("More Site Controls")).toBeDefined())
		const attrs = (name: string) => projected(patches).get(doc.find(name)!)?.attrs
		expect(attrs("site-popover")).toMatchObject({
			width: "304",
			left: "188",
			top: "88",
			tip: "251",
			maxHeight: "380",
		})
		expect(attrs("site-popover")?.height).toBeUndefined()
		expect(attrs("site-popover")?.scroll).toBeUndefined()
		expect(attrs("site-scroll")).toMatchObject({ scroll: "1", shrink: "1" })
		expect(attrs("site-arrow")).toMatchObject({ left: "233", top: "-14", inert: "1" })
		expect(attrs("site-footer")?.height).toBe("45")
		expect(attrs("site-row-icon")).toMatchObject({ width: "40", height: "40", round: "1" })
		expect(attrs("boost-row-button")).toMatchObject({ height: "52", gap: "12" })
		doc.resize({ width: 900, height: 800 })
		expect(attrs("site-popover")).toMatchObject({ left: "287", tip: "152", maxHeight: "700" })
		expect(attrs("site-arrow")?.left).toBe("134")
	} finally {
		doc.dispose()
	}
})

it("updates permission icons, state text and action feedback in an open site panel", async () => {
	const initial = {
		...sidebar(1),
		site: {
			origin: "https://example.org",
			muted: false,
			zoom: 100,
			boost: null,
			boostHost: "example.org",
			permissions: {
				Camera: "Ask",
				Microphone: "Ask",
				Location: "Ask",
				Notifications: "Ask",
				Apps: "Ask",
			},
		},
		overlay: { _tag: "SiteControls", anchor: { x: 160, y: 40, width: 28, height: 28 } },
	} as const
	const { doc, patches, commands, state } = documentFixture("view=overlay", initial)
	try {
		const click = (name: string) => doc.input({ kind: "click", id: doc.find(name)! })
		const icon = (label: string) => {
			const items = projected(patches)
			return items.get(items.get(doc.find(label)!)!.children[0]!)?.attrs
		}
		await vi.waitFor(() => expect(doc.find("Camera, Ask")).toBeDefined())
		expect(icon("Camera, Ask")?.fill).toBe("siteWell")
		click("Camera, Ask")
		await vi.waitFor(() =>
			expect(commands).toContainEqual({
				_tag: "SetSitePermission",
				permission: "Camera",
				setting: "Allow",
			}),
		)
		state({
			...initial,
			site: {
				...initial.site,
				permissions: { ...initial.site.permissions, Camera: "Allow", Microphone: "Block" },
			},
		})
		await vi.waitFor(() => expect(doc.find("Camera, Allowed")).toBeDefined())
		expect(icon("Camera, Allowed")?.fill).toBe("ink-text")
		expect(icon("Microphone, Blocked")?.fill).toBe("siteBlockedFill")
		click("Sound, On")
		click("Zoom In")
		click("boost-row-button")
		click("Copy Link")
		await vi.waitFor(() => expect(doc.find("Copied")).toBeDefined())
		expect(commands).toContainEqual({ _tag: "ToggleSiteMuted" })
		expect(commands).toContainEqual({ _tag: "ZoomSite", direction: "In" })
		expect(commands).toContainEqual({ _tag: "ZapElements" })
		expect(icon("Copied")?.confirm).toBe("1")
	} finally {
		doc.dispose()
	}
})
