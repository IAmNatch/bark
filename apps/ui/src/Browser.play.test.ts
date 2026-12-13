import type { ShellCommand } from "@bark/protocol"
import { Channel } from "@bark/protocol/channels"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { overlayHost } from "./test-overlay.ts"
import { App } from "./App.ts"
import { TAB_DRAG } from "./SplitDrop.ts"
import { Overlay } from "./Overlay.ts"
import { bridgeFrom, ShellBridge } from "./ShellBridge.ts"
import { PALETTE_EXIT_MS, THEME_EDITOR_EXIT_MS } from "./overlay-exit.ts"
import { withBrowser, memoryBrowser } from "../../shell/src/engine/portable/test-browser.ts"
import type { memoryEngine } from "../../shell/src/engine/portable/memory.ts"
import type { Browser } from "../../shell/src/browser.ts"

type Memory = ReturnType<typeof memoryEngine>

/** Two documents, each with its own IPC state baseline and the same browser clock. */
const mount = (memory: Memory) =>
	Effect.gen(function* () {
		const commands: Array<ShellCommand["_tag"]> = []
		const documentBridge = (name: "overlay" | null) =>
			Effect.gen(function* () {
				const view = memory.commands.find(
					(cmd) => cmd.op === "ui" && (cmd.query.view ?? null) === name,
				)
				if (!view) return yield* Effect.die(new Error("Missing UI view"))
				const id = view.id
				return bridgeFrom({
					send: (payload) => {
						commands.push(payload._tag)
						memory.emit({ _tag: "Message", id, channel: Channel.command, payload })
					},
					ready: () => memory.emit({ _tag: "Message", id, channel: Channel.ready, payload: null }),
					onState: (receive) => memory.onMessage(id, Channel.state, receive),
					onHistory: (receive) => memory.onMessage(id, Channel.history, receive),
				})
			})
		const app = yield* HtmlPlay.make(App, {}).pipe(
			Effect.provideService(ShellBridge, yield* documentBridge(null)),
		)
		const play = yield* HtmlPlay.make(Overlay, {}).pipe(
			Effect.provideService(ShellBridge, yield* documentBridge("overlay")),
		)
		yield* publish
		return { app, play, commands }
	})

// Let the shell publish its batched updates before settling the renderer.
const publish = TestClock.adjust("32 millis").pipe(Effect.andThen(TestHost.settle))

const withBrowserPlay = <E>(
	steps: (
		views: Effect.Success<ReturnType<typeof mount>>,
		browser: Browser["Service"],
	) => Effect.Effect<void, E, TestHost.TestHost>,
	mode: "Memory" | "Hybrid" | "FirstLaunch" = "Memory",
) =>
	withBrowser(
		(browser, memory) =>
			mount(memory).pipe(
				Effect.flatMap((views) => steps(views, browser)),
				Effect.scoped,
				Effect.provide(overlayHost),
			),
		{
			firstRun: mode === "FirstLaunch",
			trial: mode === "Hybrid" ? "Hybrid" : undefined,
			runtime: memoryBrowser().pipe(Layer.provideMerge(TestClock.layer())),
		},
	)

it("starts onboarding on a fresh profile and skips only the build on a key press", () =>
	withBrowserPlay(
		({ play }, browser) =>
			Effect.gen(function* () {
				expect(browser.state().overlay).toMatchObject({ _tag: "Intro", onboarding: true })
				yield* play.keydown("document", "Escape")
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
					.expect(HtmlLocator.role("dialog", { name: "Command Bar" }))
					.toHaveAttribute("inert")
				yield* play.expect(field).toHaveValue("")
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
			yield* play.keydown("document", "Escape")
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
			yield* play.keydown("document", "Escape")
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
			yield* play.keydown("document", "Escape")
			yield* publish
			yield* play.expect(HtmlLocator.role("dialog", { name: "Site Controls" })).toHaveAttribute("inert")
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
