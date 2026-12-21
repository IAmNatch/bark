import { ProfileId, TabId, ThemeId, type ShellCommand } from "@bark/protocol"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { Effect, Option, Stream } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { makeDemo } from "../../web/src/demo/shell.ts"
import { App } from "./App.ts"
import { Palette } from "./Palette.ts"
import { SiteControls } from "./SiteControls.ts"
import { Toast } from "./Toast.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { runPlay } from "./test-play.ts"

const mount = Effect.gen(function* () {
	const findings: string[] = []
	const copied: string[] = []
	const bridge = yield* makeDemo(
		(event) => {
			if (event.type === "finding") findings.push(event.id)
		},
		(url) =>
			Effect.sync(() => {
				copied.push(url)
			}),
	)
	const app = yield* HtmlPlay.make(App, {}).pipe(Effect.provideService(ShellBridge, bridge))
	const palette = yield* HtmlPlay.make(Palette, {}).pipe(Effect.provideService(ShellBridge, bridge))
	const state = Stream.runHead(bridge.states).pipe(Effect.map(Option.getOrThrow))
	const send = (cmd: ShellCommand) => bridge.send(cmd).pipe(Effect.andThen(TestHost.settle))
	yield* TestHost.settle
	return { app, palette, state, send, findings, copied, bridge }
})
const button = (name: string) => HtmlLocator.role("button", { name })

it("runs the landing page browser and command bar with a shared local shell", () =>
	runPlay(
		Effect.gen(function* () {
			const { app, palette, state, findings } = yield* mount
			yield* app.click(button("Work"))
			yield* app.expect(button("Work")).toHaveAttribute("aria-expanded", "false")
			expect((yield* state).folders[0]?.collapsed).toBe(true)
			yield* app.click(button("New Tab"))
			const field = HtmlLocator.role("combobox", { name: "Search or enter URL" })
			yield* palette.type(field, "weather.example")
			yield* palette.keydown(field, "Enter")
			yield* TestHost.settle
			const current = yield* state
			expect(current.overlay).toBeNull()
			expect(current.tabs.find((t) => t.id === current.activeTabId)?.url).toBe(
				"https://weather.example",
			)
			yield* TestClock.adjust("5 seconds")
			expect(findings).toEqual(["flights"])
			yield* app.click(button("Stop"))
			yield* TestClock.adjust("15 seconds")
			expect(findings).toEqual(["flights"])
			yield* app.expect(button("Stop")).toBeAbsent()
			expect((yield* state).agent.driving).toEqual([])
		}),
	))

it("keeps local navigation, pinned tabs and theme with their space", () =>
	runPlay(
		Effect.gen(function* () {
			const { send, state } = yield* mount
			const id = TabId.make("notes")
			const initial = (yield* state).tabs
			const icons = new Set(initial.map((tab) => tab.favicon))
			expect(icons.size).toBe(initial.length)
			for (const icon of icons) expect(icon).toMatch(/^data:image\/png;base64,/)
			const rooms = initial.find((tab) => tab.id === "rooms")?.favicon
			yield* send({ _tag: "NavigateTab", id, input: "rooms.example" })
			expect((yield* state).tabs.find((tab) => tab.id === id)?.favicon).toBe(rooms)
			yield* send({ _tag: "RunAction", id: "GoBack" })
			yield* send({ _tag: "MovePinnedTab", id, folder: null, index: 0 })
			yield* send({ _tag: "SelectTheme", id: ThemeId.make("moss") })
			yield* send({ _tag: "SelectProfile", id: ProfileId.make("studio") })
			expect((yield* state).themeId).toBe("sky")
			yield* send({ _tag: "SelectProfile", id: ProfileId.make("default") })
			const current = yield* state
			expect(current.themeId).toBe("moss")
			expect(current.tabs.find((t) => t.id === id)).toMatchObject({
				zone: "Pinned",
				url: "https://notes.example",
				favicon: initial.find((tab) => tab.id === id)?.favicon,
				canGoForward: true,
			})
			yield* send({ _tag: "RunAction", id: "GoForward" })
			expect((yield* state).tabs.find((t) => t.id === id)).toMatchObject({
				url: "https://rooms.example",
				favicon: rooms,
			})
		}),
	))

it("confirms the active URL and restarts the toast on another copy", () =>
	runPlay(
		Effect.gen(function* () {
			const { app, state, copied, bridge } = yield* mount
			const toast = yield* HtmlPlay.make(Toast, {}).pipe(Effect.provideService(ShellBridge, bridge))
			const status = HtmlLocator.role("status")
			const copy = () => app.click(button("Copy Link")).pipe(Effect.andThen(TestHost.settle))
			yield* copy()
			expect(copied).toEqual(["https://notes.example"])
			const first = (yield* state).toast
			expect(first?.kind).toBe("CopiedUrl")
			yield* toast.expect(status).toHaveText("Copied URL")
			yield* TestClock.adjust(1500)
			yield* copy()
			const second = (yield* state).toast
			expect(second?.id).not.toBe(first?.id)
			yield* TestClock.adjust(501)
			expect((yield* state).toast).toEqual(second)
			yield* TestClock.adjust(1500)
			expect((yield* state).toast).toBeNull()
			yield* TestClock.adjust(200)
			yield* toast.expect(status).toBeAbsent()
		}),
	))

it("reports a blocked clipboard without confirming a copy", () =>
	runPlay(
		Effect.gen(function* () {
			const messages: string[] = []
			const bridge = yield* makeDemo(
				(event) => {
					if (event.type === "notice") messages.push(event.text)
				},
				() => Effect.fail("denied"),
			)
			const app = yield* HtmlPlay.make(App, {}).pipe(Effect.provideService(ShellBridge, bridge))
			yield* TestHost.settle
			yield* app.click(button("Copy Link"))
			yield* TestHost.settle
			expect(messages).toEqual(["Couldn’t copy the link."])
			expect(Option.getOrThrow(yield* Stream.runHead(bridge.states)).toast).toBeNull()
		}),
	))

it("keeps Site Controls and Boosts local to the selected demo site and space", () =>
	runPlay(
		Effect.gen(function* () {
			const { send, state, bridge, copied } = yield* mount
			const controls = yield* HtmlPlay.make(SiteControls, {}).pipe(
				Effect.provideService(ShellBridge, bridge),
			)
			const open = send({ _tag: "OpenSiteControls", anchor: { x: 220, y: 48, width: 28, height: 28 } })
			const press = (name: string | RegExp) =>
				controls.click(HtmlLocator.role("button", { name })).pipe(Effect.andThen(TestHost.settle))
			yield* open
			yield* press("Copy Link")
			expect(copied).toEqual(["https://notes.example"])
			expect((yield* state).overlay?._tag).toBe("SiteControls")
			yield* press(/^Camera/)
			yield* press(/^Sound/)
			yield* press(/^Dark Mode/)
			yield* press("Zoom In")
			yield* press(/^Boost notes.example/)
			yield* press("Serif")
			expect((yield* state).site).toMatchObject({
				permissions: { Camera: "Allow" },
				muted: true,
				darkMode: true,
				zoom: 110,
				boost: { font: "Serif" },
			})
			yield* send({ _tag: "SelectTab", id: TabId.make("rooms") })
			expect((yield* state).site).toMatchObject({
				permissions: { Camera: "Ask" },
				muted: false,
				darkMode: false,
				zoom: 100,
				boost: null,
			})
			yield* send({ _tag: "SelectTab", id: TabId.make("notes") })
			yield* open
			yield* press("More Site Controls")
			const menu = (yield* state).menu
			if (!menu) throw new Error("Missing Site Controls menu")
			yield* send({ _tag: "ChooseMenuItem", menu: menu.id, item: 1 })
			expect((yield* state).site).toMatchObject({ permissions: { Camera: "Ask" }, zoom: 110 })
			expect((yield* state).overlay).toBeNull()
			yield* send({ _tag: "SelectProfile", id: ProfileId.make("studio") })
			yield* send({ _tag: "OpenTab", input: "notes.example" })
			expect((yield* state).site).toMatchObject({
				origin: "https://notes.example",
				zoom: 100,
				boost: null,
			})
		}),
	))

it("opens local shortcuts from the real command bar and restores a closed tab's back stack", () =>
	runPlay(
		Effect.gen(function* () {
			const { app, palette, state, send, bridge } = yield* mount
			yield* app.click(button("New Tab"))
			const field = HtmlLocator.role("combobox", { name: "Search or enter URL" })
			yield* palette.type(field, "tram28")
			yield* palette.keydown(field, "Enter")
			yield* TestHost.settle
			const active = Effect.gen(function* () {
				const current = yield* state
				return current.tabs.find((tab) => tab.id === current.activeTabId)!
			})
			const night = yield* active
			expect(night.url).toBe("https://notes.example/night")
			yield* send({ _tag: "NavigateTab", id: night.id, input: "spotify.com" })
			expect((yield* active).url).toBe("https://radio.example")
			yield* send({ _tag: "CloseTab", id: night.id })
			expect((yield* state).closedTabs).toBe(1)
			yield* send({ _tag: "RunAction", id: "ReopenClosedTab" })
			const restored = yield* active
			expect(restored).toMatchObject({ url: "https://radio.example", canGoBack: true })
			yield* send({ _tag: "RunAction", id: "GoBack" })
			expect(yield* active).toMatchObject({ url: night.url, canGoForward: true })
			yield* send({ _tag: "NavigateTab", id: restored.id, input: "woof" })
			expect(yield* active).toMatchObject({ url: "https://dog.example", canGoForward: false })
			const history = Stream.runHead(bridge.histories).pipe(Effect.map(Option.getOrThrow))
			expect((yield* history).map((entry) => entry.url)).toEqual([
				"https://dog.example",
				night.url,
				"https://radio.example",
			])
			yield* send({ _tag: "DeleteHistoryEntry", url: night.url })
			expect(yield* history).toHaveLength(2)
			yield* send({ _tag: "SelectProfile", id: ProfileId.make("studio") })
			expect(yield* history).toEqual([])
			expect((yield* state).closedTabs).toBe(0)
		}),
	))

it("keeps local routes, searches and input that looks like a script inside the demo", () =>
	runPlay(
		Effect.gen(function* () {
			const { send, state } = yield* mount
			const id = TabId.make("notes")
			const visit = (input: string) =>
				send({ _tag: "NavigateTab", id, input }).pipe(
					Effect.andThen(state),
					Effect.map((s) => new URL(s.tabs.find((t) => t.id === id)!.url)),
				)
			expect((yield* visit("https://mail.example/ana?reply=1#last")).href).toBe(
				"https://mail.example/ana?reply=1#last",
			)
			for (const text of [
				"tea & pastry + Lisbon",
				"https://mail.example.invalid/",
				"javascript:alert(1)",
				"data:text/html,test",
			]) {
				const url = yield* visit(text)
				expect(url.origin).toBe("https://search.example")
				expect(url.searchParams.get("q")).toBe(text)
			}
		}),
	))

it("runs extensions from Site Controls, installs from the gallery and isolates each profile", () =>
	runPlay(
		Effect.gen(function* () {
			const { bridge, app, state, send } = yield* mount
			const controls = yield* HtmlPlay.make(SiteControls, {}).pipe(
				Effect.provideService(ShellBridge, bridge),
			)
			const open = send({ _tag: "OpenSiteControls", anchor: { x: 220, y: 48, width: 28, height: 28 } })
			const press = (label: string) =>
				controls.click(button(label)).pipe(Effect.andThen(TestHost.settle))
			yield* open
			yield* press("Show Keepsake in the Address Bar")
			yield* press("Keepsake")
			const current = yield* state
			expect(current.overlay).toBeNull()
			expect(current.extensions.find((e) => e.id === "keepsake")).toMatchObject({
				pinned: true,
				badge: { text: "✓" },
			})
			expect(bridge.session(current.activeProfileId).extensions.saved()).toEqual([
				{ url: "https://notes.example", title: "Lisbon in April" },
			])
			yield* app.expect(button("Keepsake, ✓")).toExist()
			yield* open
			yield* press("Add Extension")
			const gallery = yield* state
			expect(gallery.tabs.find((tab) => tab.id === gallery.activeTabId)?.url).toBe(
				"https://extensions.example",
			)
			yield* send({ _tag: "InstallExtension", id: "headphones" })
			yield* send({ _tag: "InstallExtension", id: "not-in-gallery" })
			yield* send({ _tag: "ToggleExtensionPinned", id: "headphones" })
			expect((yield* state).extensions).toHaveLength(4)
			yield* app.expect(button("Radio dial")).toExist()
			yield* send({ _tag: "SelectProfile", id: ProfileId.make("studio") })
			expect((yield* state).extensions.some((e) => e.pinned || e.id === "headphones")).toBe(false)
			yield* send({ _tag: "SelectProfile", id: current.activeProfileId })
			yield* send({ _tag: "UninstallExtension", id: "headphones" })
			yield* app.expect(button("Radio dial")).toBeAbsent()
		}),
	))

it("routes a page context menu to the shared find bar and closes it independently", () =>
	runPlay(
		Effect.gen(function* () {
			const { bridge, send, state } = yield* mount
			bridge.pageMenu(440, 230)
			const menu = (yield* state).menu
			if (!menu) throw new Error("Missing page menu")
			expect(menu.items[0]).toMatchObject({ label: "Back", enabled: false })
			const action = menu.items.find((item) => item._tag === "Action" && item.label === "Find in Page…")
			if (action?._tag !== "Action") throw new Error("Missing Find")
			yield* send({ _tag: "ChooseMenuItem", menu: menu.id, item: action.id })
			expect((yield* state).menu).toBeNull()
			expect((yield* state).overlay?._tag).toBe("Find")
			yield* send({ _tag: "CloseOverlay" })
			expect((yield* state).overlay).toBeNull()
		}),
	))

it("opens narrow demos on the postcard and returns to the document after picking a tab", () =>
	runPlay(
		Effect.gen(function* () {
			const bridge = yield* makeDemo(
				() => {},
				() => Effect.void,
				() => ({ width: 360, height: 640 }),
			)
			const state = Stream.runHead(bridge.states).pipe(Effect.map(Option.getOrThrow))
			expect(yield* state).toMatchObject({ sidebarVisible: false, activeTabId: "notes" })
			yield* bridge.send({ _tag: "RunAction", id: "ToggleSidebar" })
			expect(yield* state).toMatchObject({ sidebarVisible: true, sidebarWidth: 360 })
			yield* bridge.send({ _tag: "SelectTab", id: TabId.make("mail") })
			expect(yield* state).toMatchObject({ sidebarVisible: false, activeTabId: "mail" })
		}),
	))
