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
