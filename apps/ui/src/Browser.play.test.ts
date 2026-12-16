import { ShellCommand } from "@bark/protocol"
import { Channel } from "@bark/protocol/channels"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { overlayHost } from "./test-overlay.ts"
import { App } from "./App.ts"
import { SHARED_DRAG } from "./app/def.ts"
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
					(cmd) => cmd.op === "ui" && new URL(cmd.url).searchParams.get("view") === name,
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
	mode: "Memory" | "Hybrid" = "Memory",
) =>
	withBrowser(
		(browser, memory) =>
			mount(memory).pipe(
				Effect.flatMap((views) => steps(views, browser)),
				Effect.scoped,
				Effect.provide(overlayHost),
			),
		{
			trial: mode === "Hybrid" ? "Hybrid" : undefined,
			runtime: memoryBrowser().pipe(Layer.provideMerge(TestClock.layer())),
		},
	)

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

it("opens a shared Favorite once per profile and stays in the current profile", () =>
	withBrowserPlay(({ app, play }, browser) =>
		Effect.gen(function* () {
			const first = browser.state().activeProfileId
			const id = browser.openTab("https://work.example/", true, "Favorite")
			browser.runUserAction("NewProfile", "Ui")
			while (browser.state().activeProfileId === first) yield* publish
			yield* publish
			const second = browser.state().activeProfileId
			const shared = HtmlLocator.role("button", { name: /Shared from / })
			yield* app.expect(shared).toBeAbsent()
			browser.runUserAction("ShowSettings", "Ui")
			yield* publish
			const toggle = HtmlLocator.role("switch", { name: "Share Favorites across profiles" })
			yield* play.click(toggle)
			yield* publish
			expect(browser.state().shareFavorites).toBe(true)
			expect(browser.state().tabs.some((tab) => tab.id === id)).toBe(false)
			browser.runUserAction("ShowSettings", "Ui")
			yield* publish
			yield* app.click(shared)
			yield* publish
			expect(browser.state().activeProfileId).toBe(second)
			const local = browser.state().activeTabId
			expect(local).not.toBe(id)
			expect(browser.state().tabs.find((tab) => tab.id === local)).toMatchObject({
				url: "https://work.example/",
				zone: "Favorite",
			})
			yield* app.expect(shared).toHaveAttribute("aria-current", "page")
			expect(browser.state().tabs.filter((tab) => tab.zone === "Today")).toHaveLength(0)
			browser.openTab("https://other.example/", true, "Today")
			yield* publish
			yield* app.click(shared)
			yield* publish
			expect(browser.state().activeProfileId).toBe(second)
			expect(browser.state().activeTabId).toBe(local)
			expect(browser.state().tabs.filter((tab) => tab.url === "https://work.example/")).toHaveLength(1)
			browser.runUserAction("ShowSettings", "Ui")
			yield* publish
			yield* play.click(toggle)
			yield* publish
			yield* app.expect(shared).toBeAbsent()
			expect(browser.state().tabs.some((tab) => tab.id === local)).toBe(false)
			expect(
				browser
					.state()
					.profiles.find((owner) => owner.id === first)
					?.tabs.find((tab) => tab.id === id)?.zone,
			).toBe("Favorite")
		}),
	))

it("keeps Private Favorites separate in both directions", () =>
	withBrowserPlay(({ app }, browser) =>
		Effect.gen(function* () {
			browser.run(ShellCommand.cases.SetShareFavorites.make({ enabled: true }))
			browser.openTab("https://work.example/", true, "Favorite")
			browser.runUserAction("NewPrivateProfile", "Ui")
			while (!browser.privateOnScreen()) yield* publish
			browser.openTab("https://private.example/", true, "Favorite")
			yield* publish
			yield* app.expect(HtmlLocator.role("button", { name: /Shared from / })).toBeAbsent()
		}),
	))

it("adopts a matching Today page and releases it when the source Favorite is removed", () =>
	withBrowserPlay(({ app }, browser) =>
		Effect.gen(function* () {
			const first = browser.state().activeProfileId
			const url = "https://work.example/"
			const id = browser.openTab(url, true, "Favorite")
			browser.run(ShellCommand.cases.SetShareFavorites.make({ enabled: true }))
			browser.runUserAction("NewProfile", "Ui")
			while (browser.state().activeProfileId === first) yield* publish
			const local = browser.openTab(url, true, "Today")
			yield* publish
			const shared = HtmlLocator.role("button", { name: /Shared from / })
			yield* app.click(shared)
			yield* publish
			yield* app.expect(shared).toHaveAttribute("aria-current", "page")
			expect(browser.state().tabs).toMatchObject([{ id: local, zone: "Favorite" }])
			browser.run(
				ShellCommand.cases.NavigateTab.make({ id: local, input: "https://work.example/next" }),
			)
			yield* publish
			yield* app.click(shared)
			yield* publish
			expect(browser.state().tabs).toMatchObject([
				{ id: local, zone: "Favorite", url: "https://work.example/next" },
			])
			browser.run(ShellCommand.cases.RemoveTab.make({ id }))
			yield* publish
			yield* app.expect(shared).toBeAbsent()
			expect(browser.state().tabs).toMatchObject([{ id: local, zone: "Today" }])
		}),
	))

it("keeps the same Favorite order across profiles after sharing is re-enabled", () =>
	withBrowserPlay(({ app }, browser) =>
		Effect.gen(function* () {
			const first = browser.state().activeProfileId
			const share = (enabled: boolean) =>
				browser.run(ShellCommand.cases.SetShareFavorites.make({ enabled }))
			share(true)
			browser.runUserAction("NewProfile", "Ui")
			while (browser.state().activeProfileId === first) yield* publish
			const second = browser.state().activeProfileId
			browser.openTab("https://google.example/", true, "Favorite")
			browser.run(ShellCommand.cases.SelectProfile.make({ id: first }))
			share(false)
			browser.openTab("https://youtube.example/", true, "Favorite")
			yield* publish
			const order = () =>
				app.root
					.all(
						Locator.inside(
							Locator.attr("class", "profile-pane active"),
							Locator.attr("class", "favorite-select"),
						),
					)
					.map((node) => node.attrs?.["aria-label"]?.split(" — ")[0])
			expect(order()).toEqual(["youtube.example"])
			share(true)
			yield* publish
			expect(order()).toEqual(["youtube.example", "google.example"])
			browser.run(ShellCommand.cases.SelectProfile.make({ id: second }))
			yield* publish
			expect(order()).toEqual(["youtube.example", "google.example"])
		}),
	))

it("interleaves Favorites from different profiles and remembers the grid after toggling", () =>
	withBrowserPlay(({ app }, browser) =>
		Effect.gen(function* () {
			const first = browser.state().activeProfileId
			const a = browser.openTab("https://a.example/", true, "Favorite")
			const b = browser.openTab("https://b.example/", true, "Favorite")
			browser.runUserAction("NewProfile", "Ui")
			while (browser.state().activeProfileId === first) yield* publish
			const second = browser.state().activeProfileId
			const c = browser.openTab("https://c.example/", true, "Favorite")
			const share = (enabled: boolean) =>
				browser.run(ShellCommand.cases.SetShareFavorites.make({ enabled }))
			const tile = (name: RegExp) =>
				Locator.inside(
					Locator.attr("class", "profile-pane active"),
					HtmlLocator.role("button", { name }),
				)
			share(true)
			yield* publish
			expect(browser.state().sharedFavoriteOrder).toEqual([c, a, b])
			yield* app.drop(tile(/^b\.example/), { data: { [TAB_DRAG]: c }, width: 52, x: 5 })
			yield* publish
			expect(browser.state().sharedFavoriteOrder).toEqual([a, c, b])
			browser.run(ShellCommand.cases.SelectProfile.make({ id: first }))
			yield* publish
			yield* app.drop(tile(/^b\.example/), { data: { [SHARED_DRAG]: c }, width: 52, x: 48 })
			yield* publish
			expect(browser.state().sharedFavoriteOrder).toEqual([a, b, c])
			yield* app.drop(tile(/^a\.example/), { data: { [SHARED_DRAG]: c }, width: 52, x: 48 })
			yield* publish
			expect(browser.state().sharedFavoriteOrder).toEqual([a, c, b])
			share(false)
			yield* publish
			yield* app.expect(tile(/^c\.example/)).toBeAbsent()
			expect(
				browser
					.state()
					.tabs.filter((tab) => tab.zone === "Favorite")
					.map((tab) => tab.id),
			).toEqual([a, b])
			const d = browser.openTab("https://d.example/", true, "Favorite")
			share(true)
			yield* publish
			expect(browser.state().sharedFavoriteOrder).toEqual([a, c, b, d])
			browser.run(ShellCommand.cases.SelectProfile.make({ id: second }))
			yield* publish
			expect(browser.state().sharedFavoriteOrder).toEqual([a, c, b, d])
			expect(
				browser
					.state()
					.tabs.filter((tab) => tab.zone === "Favorite")
					.map((tab) => tab.id),
			).toEqual([c])
		}),
	))

it("returns a borrowed Today tab on disable and ignores stale drops from other profiles", () =>
	withBrowserPlay(({ app }, browser) =>
		Effect.gen(function* () {
			const first = browser.state().activeProfileId
			const url = "https://borrowed.example/"
			const source = browser.openTab(url, true, "Favorite")
			browser.runUserAction("NewProfile", "Ui")
			while (browser.state().activeProfileId === first) yield* publish
			const second = browser.state().activeProfileId
			const own = browser.openTab("https://local.example/", true, "Favorite")
			const borrowed = browser.openTab(url, true, "Today")
			browser.run(ShellCommand.cases.SetShareFavorites.make({ enabled: true }))
			yield* publish
			const shared = Locator.inside(
				Locator.attr("class", "profile-pane active"),
				HtmlLocator.role("button", { name: /Shared from / }),
			)
			yield* app.click(shared)
			yield* publish
			yield* app.expect(shared).toHaveAttribute("aria-current", "page")
			expect(browser.state().sharedFavoriteOrder).toEqual([own, source])
			browser.run(ShellCommand.cases.SetShareFavorites.make({ enabled: false }))
			browser.run(ShellCommand.cases.MoveSharedFavorite.make({ id: source, index: 0 }))
			yield* publish
			yield* app.expect(shared).toBeAbsent()
			expect(browser.state().activeProfileId).toBe(second)
			expect(browser.state().activeTabId).toBe(borrowed)
			expect(browser.state().tabs).toMatchObject([
				{ id: own, zone: "Favorite" },
				{ id: borrowed, zone: "Today", url },
			])
			browser.run(ShellCommand.cases.SetShareFavorites.make({ enabled: true }))
			yield* publish
			expect(browser.state().sharedFavoriteOrder).toEqual([own, source])
			yield* app.click(shared)
			yield* publish
			expect(browser.state().activeTabId).toBe(borrowed)
			expect(browser.state().tabs).toHaveLength(2)
		}),
	))
