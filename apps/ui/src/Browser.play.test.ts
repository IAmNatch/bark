import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { TAB_DRAG } from "./SplitDrop.ts"
import { PALETTE_EXIT_MS, THEME_EDITOR_EXIT_MS } from "./overlay-exit.ts"
import { publish, publishUntil, withBrowserPlay } from "./test-browser-play.ts"

it("starts onboarding on a fresh profile and skips only the build on a key press", () =>
	withBrowserPlay(
		({ play }, browser) =>
			Effect.gen(function* () {
				expect(browser.state().overlay).toMatchObject({ _tag: "Intro", onboarding: true })
				yield* play.press("Escape")
				yield* publish
				yield* play.expect(HtmlLocator.role("button", { name: /Get Started/ })).toExist()
				yield* TestClock.adjust("3 seconds")
				expect(browser.state().overlay?._tag).toBe("Intro")
			}),
		"FirstLaunch",
	))

it.each(["Memory", "Hybrid"] as const)("opens a tab through the %s engine and updates the overlay", (mode) =>
	withBrowserPlay(
		({ app, play }, browser) =>
			Effect.gen(function* () {
				yield* app.click(HtmlLocator.role("button", { name: "New Tab" }))
				yield* publish
				const field = HtmlLocator.role("combobox", { name: "Search or enter URL" })
				const url = mode === "Hybrid" ? "https://www.netflix.com/browse" : "https://example.org/test"
				yield* play.type(field, url)
				yield* play.keydown(field, "Enter")
				yield* publish

				yield* TestClock.adjust(PALETTE_EXIT_MS)
				expect(browser.state().tabs.map((t) => t.url)).toContain(url)
				expect(browser.state().overlay).toBeNull()
				if (mode === "Hybrid") expect(browser.state().engineTrial?.current).toBe("WebKit")
				yield* play
					.expect(HtmlLocator.role("dialog", { name: "Command Bar", hidden: true }))
					.toHaveAttribute("inert")
				yield* play
					.expect(HtmlLocator.role("combobox", { name: "Search or enter URL", hidden: true }))
					.toHaveValue("")
			}),
		mode,
	),
)

it("opens feedback from the sidebar and cancels without sending", () =>
	withBrowserPlay(({ app, play, commands }, browser) =>
		Effect.gen(function* () {
			yield* app.click(HtmlLocator.role("button", { name: "Send Feedback" }))
			yield* publish
			yield* play.expect(HtmlLocator.role("dialog", { name: "Send Feedback" })).toExist()
			yield* play.type(Locator.attr("aria-label", "Title"), "Discard this draft")
			yield* play.click(HtmlLocator.role("button", { name: "Cancel" }))
			yield* publish
			expect(browser.state().overlay).toBeNull()
			yield* TestClock.adjust(PALETTE_EXIT_MS)
			yield* play.expect(HtmlLocator.role("dialog", { name: "Send Feedback" })).toBeAbsent()
			expect(commands).toContain("CloseOverlay")
			expect(commands).not.toContain("SubmitFeedback")
		}),
	))

it("opens and dismisses downloads through the sidebar", () =>
	withBrowserPlay(({ app, play }, browser) =>
		Effect.gen(function* () {
			yield* app.click(HtmlLocator.role("button", { name: "Downloads" }))
			yield* publish
			yield* play.expect(HtmlLocator.role("dialog", { name: "Downloads" })).toExist()
			yield* play.press("Escape")
			yield* publish
			expect(browser.state().overlay).toBeNull()
		}),
	))

it("creates a folder, pins a dropped tab into it and toggles the folder", () =>
	withBrowserPlay(({ app, play }, browser) =>
		Effect.gen(function* () {
			const id = browser.openTab("https://work.example/", true, "Today")
			yield* publish
			yield* app.click(HtmlLocator.role("button", { name: "New" }))
			yield* publish
			yield* play.click(HtmlLocator.role("menuitem", { name: /New Folder/ }))
			yield* publish
			const field = Locator.attr("aria-label", "Folder Name")
			yield* app.type(field, "Work")
			yield* app.keydown(field, "Enter")
			yield* publish
			const folder = HtmlLocator.role("button", { name: "Work" })
			yield* app.drop(folder, { data: { [TAB_DRAG]: id }, height: 30, y: 20 })
			yield* publish
			const work = browser.state().folders.find((item) => item.name === "Work")
			expect(work).toBeDefined()
			expect(browser.state().tabs.find((tab) => tab.id === id)).toMatchObject({
				zone: "Pinned",
				folder: work?.id,
			})
			yield* app.click(folder)
			yield* publish
			yield* app.expect(folder).toHaveAttribute("aria-expanded", "false")
			yield* app.click(folder)
			yield* publish
			yield* app.expect(folder).toHaveAttribute("aria-expanded", "true")
		}),
	))

it("opens a second pane from the split palette and restores a single tab on close", () =>
	withBrowserPlay(({ app, play }, browser) =>
		Effect.gen(function* () {
			const original = browser.openTab("https://first.example/", true, "Today")
			browser.runUserAction("SplitView", "Ui")
			yield* publish
			const field = HtmlLocator.role("combobox", { name: "Search or enter URL" })
			yield* play.type(field, "https://second.example/")
			yield* play.keydown(field, "Enter")
			yield* publish
			const split = Locator.attr("aria-label", "Split View")
			yield* app.expect(split).toExist()
			const second = browser.state().tabs.find((tab) => tab.url === "https://second.example/")
			expect(second).toBeDefined()
			expect(browser.state().splits[0]?.tabs).toEqual([original, second?.id])
			yield* app.click(HtmlLocator.role("button", { name: "Close second.example" }))
			yield* publish
			yield* app.expect(split).toBeAbsent()
			expect(browser.state().tabs.some((tab) => tab.id === second?.id)).toBe(false)
			expect(browser.activeTabId()).toBe(original)
		}),
	))

it("applies a theme mode to the active profile and reflects it after reopening", () =>
	withBrowserPlay(({ play }, browser) =>
		Effect.gen(function* () {
			browser.runUserAction("EditTheme", "Ui")
			yield* publish
			const dark = HtmlLocator.role("button", { name: "Dark" })
			yield* play.expect(dark).toHaveAttribute("aria-pressed", "false")
			yield* play.click(dark)
			yield* publish
			yield* play.expect(dark).toHaveAttribute("aria-pressed", "true")
			yield* play.press("Escape")
			yield* publish
			expect(browser.state().overlay).toBeNull()
			yield* TestClock.adjust(THEME_EDITOR_EXIT_MS)
			yield* play.expect(dark).toBeAbsent()
			browser.runUserAction("EditTheme", "Ui")
			yield* publish
			yield* play.expect(dark).toHaveAttribute("aria-pressed", "true")
			const state = browser.state()
			expect(state.profiles.find((profile) => profile.id === state.activeProfileId)?.themeId).toBe(
				state.themeId,
			)
			expect(state.themes.find((theme) => theme.id === state.themeId)?.look).toMatchObject({
				_tag: "Fixed",
				backdrop: { scheme: "Dark" },
			})
		}),
	))

it.each([
	["ImportFromArc", "Arc isn’t on this computer"],
	["ImportBookmarks", "No other browser here"],
] as const)("shows an empty %s scan without reading local profiles", (action, heading) =>
	withBrowserPlay(({ play }, browser) =>
		Effect.gen(function* () {
			browser.runUserAction(action, "Ui")
			yield* publish
			yield* play.expect(Locator.text(heading)).toExist()
			yield* play.click(HtmlLocator.role("button", { name: "Close" }))
			yield* publish
			expect(browser.state().overlay).toBeNull()
		}),
	),
)

it("clears Copy Link feedback when site controls reopen during the previous exit", () =>
	withBrowserPlay(({ play }, browser) =>
		Effect.gen(function* () {
			browser.openTab("https://controls.example/", true, "Today")
			const open = () =>
				browser.run({ _tag: "OpenSiteControls", anchor: { x: 120, y: 20, width: 28, height: 28 } })
			open()
			yield* publish
			const button = (name: string) => HtmlLocator.role("button", { name })
			yield* play.click(button("Copy Link"))
			yield* publish
			yield* play.expect(button("Copied")).toExist()
			yield* play.press("Escape")
			yield* publish
			yield* play
				.expect(HtmlLocator.role("dialog", { name: "Site Controls", hidden: true }))
				.toHaveAttribute("inert")
			open()
			yield* publish
			yield* play.expect(button("Copy Link")).toExist()
			yield* play.click(button("Zoom In"))
			yield* publish
			yield* TestClock.adjust(200)
			expect(browser.state().overlay?._tag).toBe("SiteControls")
			expect(browser.state().toast).toBeNull()
			yield* play.expect(Locator.text("110%")).toExist()
		}),
	))

it("forgets a filtered Archive entry without restoring it or removing other entries", () =>
	withBrowserPlay(({ app, play }, browser) =>
		Effect.gen(function* () {
			browser.openTab("https://discard.example/", true, "Today")
			browser.openTab("https://keep.example/", true, "Today")
			const current = browser.openTab("https://active.example/", true, "Today")
			yield* publish
			yield* app.click(HtmlLocator.role("button", { name: "Clear" }))
			yield* publish
			browser.runUserAction("ShowArchive", "Ui")
			yield* publish
			const field = Locator.attr("aria-label", "Search the Archive")
			yield* play.type(field, "discard")
			yield* play.click(HtmlLocator.role("button", { name: "Remove from Archive" }))
			const empty = Locator.text("No matching tabs. Try a different title or address.")
			yield* publishUntil("the filtered Archive to empty", () => play.root.query(empty) !== undefined)

			expect(browser.activeTabId()).toBe(current)
			expect(browser.state().archive.tabs.map((tab) => tab.url)).toEqual(["https://keep.example/"])
			yield* play.expect(field).toHaveValue("discard")
			yield* play.expect(HtmlLocator.role("option", { name: /discard.example/ })).toBeAbsent()
		}),
	))

it("names the next tab and site engines independently in General settings", () =>
	withBrowserPlay(
		({ play }, browser) =>
			Effect.gen(function* () {
				const url = "https://routing.example/"
				const tab = browser.openTab(url, true, "Today")
				yield* publishUntil("first engine", () => browser.contentsOf(tab)?.url() === url)
				const settings = Effect.gen(function* () {
					browser.runUserAction("ShowSettings", "Ui")
					yield* publish
					yield* play.click(HtmlLocator.role("tab", { name: "General" }))
					yield* publish
				})
				const button = (name: string) => HtmlLocator.role("button", { name })
				yield* settings
				yield* play.click(button("Open in Reader"))
				yield* publishUntil(
					"tab moved to Reader",
					() =>
						browser.state().engineTrial?.current === "Reader" &&
						browser.contentsOf(tab)?.url() === url,
				)
				yield* settings
				yield* play.expect(button("Open in Canvas")).toExist()
				yield* play.click(button("Use Reader for This Site"))
				yield* publish
				expect(browser.state().engineTrial).toMatchObject({
					current: "Reader",
					siteEngine: "Reader",
					nextSite: "Canvas",
				})
			}),
		"Memory",
		{ engines: ["Text", "Reader", "Canvas"] },
	))
