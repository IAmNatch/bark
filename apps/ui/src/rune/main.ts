import { openProfile } from "./profile.ts"
import { trialUrl } from "../../../shell/src/engine/trial.ts"
import { readFileSync } from "node:fs"
import { runeDocument } from "./Document.ts"
import { pictureResources } from "./Pictures.ts"
import { ACTIONS, ModManifest, ShellCommand, hexOfHsl, type BrowserState } from "@bark/protocol"
import { shownTheme, themeTokens } from "../theme.ts"
import { wordsOf } from "../Toast.ts"
import { offscreenInput } from "./offscreen.ts"
import { Input } from "./Host.ts"
import { splitDrag } from "./SplitDrag.ts"
import { join } from "node:path"
import { Channel } from "@bark/protocol/channels"
import { Effect, Layer, Schedule, Schema, Option } from "effect"
import { bridgeFrom, ShellBridge, type BarkPreload } from "../ShellBridge.ts"
import { mountShell } from "./Shell.ts"
import { Browser } from "../../../shell/src/browser.ts"
import { emptyImports } from "../../../shell/src/engine/portable/empty-imports.ts"
import { developmentBrowser } from "../../../shell/src/runtime.ts"
import { portablePlatform } from "../../../shell/src/engine/portable/platform.ts"
import { events, type Transport } from "../../../shell/src/engine/portable/transport.ts"
import { webKit } from "../../../shell/src/engine/webkit/bridge.ts"
import { acceptPages, smoke } from "../../../shell/src/engine/trial/window.ts"

const profileDirectory = openProfile(smoke)
const address = process.argv[2]
const start = address && trialUrl(address)
if (address && !start) throw new Error("Expected an HTTP or HTTPS address")
const documents = new Map<number, ReturnType<typeof runeDocument>>()
const appearanceChanges = events<void>()
let dark = false
let reduceMotion = false
let openIncoming: ((url: string) => void) | undefined
let slideId = 0
let sidebarTick: ((progress: number) => void) | undefined
let selectAt: ((profile: boolean, index: number) => void) | undefined
let popup: (() => void) | undefined
let windowId: number | undefined
let overlayId: number | undefined
let toolbarId: number | undefined
let secondaryWindow: number | undefined
let toastProbe = ""
let receivedIcon = false
const decodeInput = Schema.decodeUnknownOption(Schema.fromJsonString(Input))
const binary = join(import.meta.dirname, "release/bark-rune")
const replay = smoke && process.env.BARK_RUNE_INPUT === "offscreen" ? offscreenInput(binary) : undefined
let routeSplitDrag: ReturnType<typeof splitDrag> | undefined
let input: ((event: typeof Input.Type) => boolean) | undefined
const {
	transport: web,
	exited,
	write,
	dispatch,
} = webKit(binary, "rune", (line) => {
	if (line.startsWith("cover-drawn ")) {
		documents.get(Number(line.slice(12)))?.coverDrawn()
		return true
	}
	if (line === "overlay-blur") {
		if (overlayId !== undefined) documents.get(overlayId)?.windowBlur()
		return true
	}
	if (line.startsWith("sidebar-frame ")) {
		const [, generation, time] = line.split(" ")
		if (Number(generation) === slideId) sidebarTick?.(Number(time))
		return true
	}
	if (line.startsWith("select-at ")) {
		const [, target, index] = line.split(" ")
		selectAt?.(target === "profile", Number(index))
		return true
	}
	if (line === "little") {
		popup?.()
		return true
	}
	if (line.startsWith("motion ")) {
		reduceMotion = line === "motion reduce"
		return true
	}
	if (line.startsWith("toast ")) {
		toastProbe = line.slice(6)
		return true
	}
	if (line === "appearance Dark" || line === "appearance Light") {
		const next = line === "appearance Dark"
		if (dark !== next) {
			dark = next
			appearanceChanges.emit()
		}
		return true
	}
	if (!line.startsWith("event ")) return false
	const event = decodeInput(line.slice(6))
	if (Option.isSome(event)) {
		if (event.value.surface) documents.get(event.value.surface)?.input(event.value)
		else {
			routeSplitDrag?.(event.value)
			input?.(event.value)
		}
	}
	return true
})

// Browser creates the main UI first, then the transparent overlay. Keep the primary
// page identity for the state publisher and command checks, without creating a WKWebView.
let main: number | undefined
let receiveState: Parameters<BarkPreload["onState"]>[0] | undefined
const bridge = bridgeFrom(
	{
		ready: () =>
			main !== undefined &&
			dispatch({ _tag: "Message", id: main, channel: Channel.ready, payload: null }),
		send: (payload) =>
			main !== undefined && dispatch({ _tag: "Message", id: main, channel: Channel.command, payload }),
		onState: (listener) => {
			receiveState = listener
			return () => {
				receiveState = undefined
			}
		},
		onHistory: () => () => {},
	},
	(state) => presentToast(state),
)
let lastToast = ""
let leaving = false
const symbols = new Map([
	["link", "link"],
	["zoom", "plus.magnifyingglass"],
	["expand", "arrow.up.right.square"],
	["chat", "bubble.left"],
	["clear", "trash"],
	["camera", "camera"],
])
const presentToast = (state: BrowserState) => {
	if (windowId === undefined || overlayId === undefined) return
	const toast = state.toast
	const base = { op: "toast", id: windowId, overlay: overlayId }
	if (!toast) {
		const interrupt = state.overlay !== null
		if (lastToast || (interrupt && leaving)) {
			write(JSON.stringify({ ...base, interrupt }))
			leaving = !interrupt
			lastToast = ""
		}
		return
	}
	const { text, glyph } = wordsOf(toast)
	const colors = themeTokens(shownTheme(state).backdrop)
	const next = JSON.stringify({
		...base,
		serial: toast.id,
		zoom: toast.zoom ?? null,
		text,
		symbol: symbols.get(glyph),
		ink: hexOfHsl(colors.text),
		surface: hexOfHsl(colors.palette),
		accent: hexOfHsl(colors.accent),
	})
	if (next !== lastToast) write(next)
	lastToast = next
	leaving = false
}
const pictures = pictureResources((id, url) => dispatch({ _tag: "Resource", id, url }))
const primaryPictures = pictures.stream((patch) => {
	if (
		smoke &&
		patch.put.some(
			(item) =>
				item.attrs.imageData?.startsWith("data:image/png;") &&
				item.attrs.src?.startsWith("bark-icon:"),
		)
	)
		receivedIcon = true
	write("patch " + JSON.stringify(patch))
})
const transport: Transport = {
	...web,
	send(cmd) {
		if (cmd.op === "resource" && pictures.receive(cmd.id, cmd.mime, cmd.data)) return
		if (cmd.op === "ui") {
			const { id, query } = cmd
			if (query.view === "overlay") overlayId = id
			if (query.view === "little") toolbarId = id
			documents.get(id)?.mount(query)
			dispatch({ _tag: "Finish", id })
			return
		}
		if (cmd.op === "window") {
			if (windowId === undefined) {
				windowId = cmd.id
				const shortcuts = Object.fromEntries(
					ACTIONS.flatMap(({ id, shortcut }) => (shortcut ? [[shortcut, id]] : [])),
				)
				return write(JSON.stringify({ ...cmd, shortcuts }))
			} else if (smoke) secondaryWindow = cmd.id
		}
		if (cmd.op === "create" && cmd.profile === null) {
			const id = cmd.id
			if (main === undefined) main = id
			else {
				write(JSON.stringify({ op: "surface", id }))
				documents.set(
					id,
					runeDocument(
						id,
						write,
						(channel, payload) => dispatch({ _tag: "Message", id, channel, payload }),
						replay ? binary : undefined,
						import.meta.dirname,
						pictures.stream((patch) => write("surface " + id + " " + JSON.stringify(patch))),
					),
				)
			}
			dispatch({ _tag: "Ready", id })
			return
		}
		const doc = documents.get(cmd.id)
		if (doc) {
			if (cmd.op === "message") return doc.message(cmd.channel, cmd.payload)
			if (cmd.op === "bounds") doc.resize(cmd.rect)
			if (cmd.op === "dispose") {
				doc.dispose()
				documents.delete(cmd.id)
			}
		}
		if (cmd.id === main) {
			if (cmd.op === "message" && cmd.channel === Channel.state) receiveState?.(cmd.payload)
			return
		}
		// The main Rune layer is the window background. AppKit composites the remaining
		// native panels and website views in their requested order above it.
		if (cmd.op === "stack" && main !== undefined) {
			const pages = cmd.pages.slice(cmd.pages.indexOf(main) + 1)
			return write(
				JSON.stringify({
					...cmd,
					pages,
					little:
						cmd.id !== windowId &&
						pages.some((id) => documents.has(id)) &&
						pages.some((id) => !documents.has(id)),
				}),
			)
		}
		web.send(cmd)
	},
}
const runtime = developmentBrowser("about:blank", smoke ? emptyImports : undefined, {
	take: (handle) => {
		openIncoming = handle
	},
}).pipe(
	Layer.provideMerge(
		portablePlatform(transport, profileDirectory, 1, !smoke, {
			nativeToasts: true,
			defaultBrowserRoute: "Settings",
			makeDefaultBrowser: Effect.sync(() => {
				write(JSON.stringify({ op: "defaultSettings", id: 0 }))
				return false
			}),
			prefersReducedMotion: () => reduceMotion,
			animateSidebar(duration, move) {
				const generation = ++slideId
				const clock = (ms: number) =>
					write(JSON.stringify({ op: "sidebarClock", id: windowId, generation, duration: ms }))
				sidebarTick = (progress) => {
					const left = move(progress)
					if (progress < 1) write("sidebar " + left)
				}
				sidebarTick(0)
				clock(duration)
				return () => {
					sidebarTick = undefined
					clock(0)
					write("sidebar end")
				}
			},
			appearance: () => (dark ? "Dark" : "Light"),
			appearanceChanges: appearanceChanges.stream,
		}),
	),
)
const mainLoop = Effect.gen(function* () {
	const browser = yield* Browser
	selectAt = (profile, index) => {
		if (profile) browser.selectProfileAt(index)
		else browser.selectTabAt(index)
	}
	popup = () => {
		const id = browser.activeTabId()
		const url = id && browser.contentsOf(id)?.url()
		if (url && /^https?:/.test(url)) openIncoming?.(url)
	}
	let logSession = 0,
		compact = 0,
		openFocus = 0
	let button = 0
	let plus = 0
	let controls = 0
	let grain = ""
	let scheme = ""
	let rows = 0
	let newTab = 0
	routeSplitDrag = splitDrag(
		() => (overlayId === undefined ? undefined : documents.get(overlayId)),
		() => browser.state(),
		(command) => browser.run(command),
	)
	input = yield* mountShell(
		(patch) => {
			write("patch " + JSON.stringify(patch))
			primaryPictures.patch(patch)
			if (smoke) {
				replay?.update(patch)
				for (const item of patch.put) {
					if (item.attrs.class?.split(" ").includes("new-button")) plus = item.id
					if (item.attrs.label === "Log focus session, 1 / 4") compact = item.id
					if (item.attrs.label === "Open Track focus sessions") openFocus = item.id
					if (item.attrs.label === "Log session") logSession = item.id
					if (item.attrs.label === "Site Controls") controls = item.id
					if (item.attrs.grain) grain = item.attrs.grain
					if (item.attrs.scheme) scheme = item.attrs.scheme
				}
				newTab =
					patch.put.find((item) => item.attrs.class?.split(" ").includes("new-tab"))?.id ?? newTab
				button = patch.put.find((item) => item.attrs.label === "WebKit · Engine check")?.id ?? button
				rows = patch.put.find((item) => item.attrs.virtual)?.children.length ?? rows
			}
		},
		import.meta.dirname,
	).pipe(Effect.provideService(ShellBridge, bridge))
	if (process.env.BARK_TRIAL_SMOKE !== "1") {
		if (start) {
			const id = browser.activeTabId()
			const page = id && browser.contentsOf(id)
			if (page && page.url() === "about:blank") page.load(start.href)
			else browser.openTab(start.href, true, "Today")
		}
		if (browser.state().overlay?._tag !== "Intro") browser.window.activate()
		return yield* Effect.never
	} else {
		const wait = (ready: () => boolean) =>
			Effect.sync(ready).pipe(
				Effect.repeat({ schedule: Schedule.spaced(30), until: Boolean }),
				Effect.timeout("10 seconds"),
				Effect.tapError(() =>
					Effect.sync(() =>
						console.error(
							"Timed out",
							ready.toString(),
							toastProbe,
							browser.state().overlay?._tag,
						),
					),
				),
			)
		const welcome = overlayId === undefined ? undefined : documents.get(overlayId)
		if (!welcome) return yield* Effect.die("Missing first-launch overlay")
		yield* wait(() => welcome.introPhase() === "Building")
		yield* wait(() => welcome.find("Get Started") !== undefined)
		yield* Effect.sleep("900 millis")
		welcome.click("Share anonymous usage")
		yield* wait(() => welcome.find("Share anonymous usage", false) !== undefined)
		welcome.click("Get Started")
		yield* wait(() => !browser.state().usageSharing && welcome.find("Dusk") !== undefined)
		yield* Effect.sleep("700 millis")
		welcome.click("Dusk")
		yield* wait(() => {
			const state = browser.state()
			return state.themes.find((t) => t.id === state.themeId)?.name === "Dusk"
		})
		welcome.click("Continue")
		yield* wait(() => welcome.find("Not Now") !== undefined)
		yield* Effect.sleep("700 millis")
		welcome.click("Not Now")
		yield* wait(() => welcome.introPhase() === "Returning")
		yield* wait(() => welcome.introPhase() === "Opening")
		yield* wait(() => welcome.introPhase() === "")
		// Alternate keyboard skips and full playback, then interrupt each onboarding replay.
		const repetitions = Math.min(
			20,
			Math.max(1, Number.parseInt(process.env.BARK_RUNE_MOTION_RUNS ?? "1", 10) || 1),
		)
		for (let run = 0; run < repetitions; run++) {
			browser.runUserAction("PlayIntro", "Ui")
			yield* wait(() => welcome.introPhase() === "Building")
			if (run % 2 === 0) welcome.key("Escape")
			else yield* wait(() => welcome.introPhase() === "Opening")
			yield* wait(() => welcome.introPhase() === "")
			browser.runUserAction("ShowOnboarding", "Ui")
			yield* wait(() => welcome.introPhase() === "Building")
			if (replay) welcome.key("Escape")
			else welcome.click("intro")
			yield* wait(() => welcome.find("Get Started") !== undefined)
			yield* Effect.sleep("850 millis")
			welcome.key("Enter")
			yield* wait(() => welcome.find("Dusk") !== undefined)
			browser.run(ShellCommand.cases.CloseOverlay.make({}))
			yield* wait(() => welcome.introPhase() === "")
		}
		console.log(
			"Native first launch, privacy, theme, Not Now, eye reveal, replay and onboarding skip passed",
		)
		yield* acceptPages()
		yield* wait(() => button !== 0)
		const id = browser.activeTabId()
		const page = id && browser.contentsOf(id)
		if (!page || (yield* page.run("document.querySelector('h1').textContent")) !== "WebKit")
			return yield* Effect.die("Missing WebKit page in the Rune shell")
		yield* wait(() => receivedIcon)
		console.log("Native profile favicon delivered to Rune")
		const second = browser.openTab("about:blank", true, "Today")
		yield* wait(() => browser.activeTabId() === second && rows === 2)
		const click = (id: number) => {
			if (!replay) return write("click " + id)
			if (!input?.(replay.click(id, browser.window.contentSize())))
				throw new Error("Missing host handler " + id)
		}
		console.log("Testing", replay ? "offscreen Rune input" : "AppKit input")
		click(button)
		yield* wait(() => browser.activeTabId() === id)
		const overlay = overlayId === undefined ? undefined : documents.get(overlayId)
		if (!overlay || !newTab) return yield* Effect.die("Missing Rune overlay or New Tab button")
		const check = (name: string) =>
			wait(() => overlay.find(name) !== undefined).pipe(
				Effect.tap(() => Effect.sync(() => overlay.check(name))),
				Effect.tapError(() => Effect.sync(() => console.error("Missing native control", name))),
			)
		const dismiss = () =>
			Effect.gen(function* () {
				browser.run(ShellCommand.cases.CloseOverlay.make({}))
				yield* wait(
					() => browser.state().overlay === null && overlay.find("palette-input") === undefined,
				)
			})
		const shortcut = (key: string, code: number) =>
			write(JSON.stringify({ op: "testShortcut", id: windowId, key, code }))
		shortcut("tab", 48)
		yield* wait(() => browser.activeTabId() === second)
		const first = browser.state().tabs[0]?.id === id
		shortcut(first ? "1" : "9", first ? 18 : 25)
		yield* wait(() => browser.activeTabId() === id && browser.state().tabs.length === 2)
		shortcut("f", 3)
		yield* wait(() => browser.state().overlay?._tag === "Find")
		yield* dismiss()
		shortcut("s", 1)
		yield* wait(() => !browser.state().sidebarVisible)
		yield* Effect.sleep("65 millis")
		shortcut("s", 1)
		yield* wait(() => browser.state().sidebarVisible && !sidebarTick)
		console.log("Native tab cycling, numbered selection, Find and sidebar reversal passed")
		browser.runUserAction("ZoomIn", "Ui")
		yield* wait(() => toastProbe.includes("rise") || toastProbe.includes("reduced"))
		const before = browser.state().toast
		browser.runUserAction("ZoomIn", "Ui")
		yield* wait(
			() =>
				browser.state().toast?.zoom !== before?.zoom &&
				(toastProbe.includes("transition") || toastProbe.includes("reduced")),
		)
		if (browser.state().toast?.id !== before?.id) return yield* Effect.die("Zoom restarted its entrance")
		console.log("Native zoom", toastProbe)
		click(newTab)
		yield* check("Search or enter URL")
		yield* wait(() => toastProbe === "hidden")
		overlay.key("rune.test")
		yield* wait(() => overlay.find("rune.test") !== undefined)
		write(JSON.stringify({ op: "control", id: overlayId, action: "testCompose" }))
		yield* Effect.sleep("80 millis")
		yield* check("rune.test")
		write(JSON.stringify({ op: "control", id: overlayId, action: "testCommit" }))
		yield* wait(() => overlay.find("rune.test仮名🌲") !== undefined)
		console.log("Native marked text and Unicode commit passed")
		overlay.key("Escape")
		yield* wait(() => browser.state().overlay === null)
		console.log("Palette interrupted the zoom toast")
		browser.runUserAction("ClearCache", "Ui")
		yield* wait(
			() =>
				toastProbe.startsWith("Cleared Cache") &&
				(toastProbe.includes("check") || toastProbe.includes("reduced")),
		)
		console.log("Native confirmation", toastProbe)
		yield* wait(() => toastProbe.includes("exit") || toastProbe === "hidden")
		if (!plus || !controls) return yield* Effect.die("Missing popover anchors")
		click(plus)
		yield* check("new-menu")
		overlay.key("ArrowUp")
		yield* wait(() => overlay.find("highlighted") !== undefined)
		overlay.key("Enter")
		yield* check("Search or enter URL")
		yield* dismiss()
		console.log("Rune keyboard selection opened the command bar")
		click(controls)
		yield* check("site-popover")
		overlay.click("More Site Controls")
		yield* check("bark-menu")
		if (!browser.state().menu?.x) return yield* Effect.die("Missing Rune menu anchor")
		overlay.key("Escape")
		yield* wait(
			() => overlay.find("bark-menu") === undefined && overlay.find("site-popover") !== undefined,
		)
		overlay.click("site-backdrop")
		yield* wait(() => browser.state().overlay === null)
		browser.runUserAction("ShowSettings", "Ui")
		yield* check("settings")
		yield* check("settings-select")
		overlay.key("Escape")
		yield* wait(() => browser.state().overlay === null)
		console.log("Nested menu, site controls and Settings passed")
		browser.runUserAction("EditTheme", "Ui")
		yield* check("te-popover")
		const previous = grain
		overlay.check("te-dial")
		overlay.step("te-dial")
		yield* wait(() => grain !== previous)
		const next = scheme === "dark" ? "Light" : "Dark"
		overlay.click(next)
		yield* wait(() => scheme === next.toLowerCase())
		yield* dismiss()
		console.log("Theme switched to", scheme, "grain opacity", grain)
		const manifest = yield* Schema.decodeEffect(Schema.fromJsonString(ModManifest))(
			readFileSync(
				join(import.meta.dirname, "../../../../packages/mod-ui/examples/focus/bark.focus.bark.json"),
				"utf8",
			),
		)
		const profile = browser.state().activeProfileId
		const focus = { profile, id: manifest.id }
		const completed = (n: number) =>
			wait(() =>
				browser.state().mods.some((m) => m.manifest.id === manifest.id && m.shared === String(n)),
			)
		browser.run({ _tag: "SaveMod", profile, manifest })
		yield* wait(() => logSession !== 0)
		click(logSession)
		yield* completed(1)
		yield* wait(() => compact !== 0 && openFocus !== 0)
		click(compact)
		yield* completed(2)
		console.log("Native sidebar and toolbar mod updated shared state")
		click(openFocus)
		yield* check("Set completed sessions to 1")
		overlay.click("Set completed sessions to 1")
		yield* completed(1)
		yield* check("Actions⌘ K")
		overlay.click("Actions⌘ K")
		yield* check("Undo last session")
		overlay.key("ArrowDown")
		overlay.key("Enter")
		yield* completed(0)
		overlay.key("ModActions")
		yield* check("Undo last session")
		overlay.key("Escape")
		yield* wait(() => overlay.find("Undo last session") === undefined)
		overlay.click("Set completed sessions to 2")
		yield* completed(2)
		overlay.key("Escape")
		yield* check("Log session")
		yield* dismiss()
		console.log("Native mod command returned to the new tab widget")
		popup()
		yield* wait(
			() =>
				toolbarId !== undefined &&
				browser.state().littleArcs.some((a) => a.title === "WebKit · Engine check"),
		)
		if (toolbarId === undefined) return yield* Effect.die("Missing popup toolbar")
		const toolbar = documents.get(toolbarId)
		if (!toolbar) return yield* Effect.die("Missing Rune toolbar")
		yield* wait(() => toolbar.find("little-arc-open") !== undefined)
		yield* wait(() => toolbar.find("Log focus session, 2 / 4") !== undefined)
		toolbar.click("Log focus session, 2 / 4")
		yield* completed(3)
		console.log("Little Arc updated the shared mod state")
		toolbar.check("little-arc-open")
		toolbar.click("little-arc-open")
		yield* wait(
			() =>
				browser.state().littleArcs.length === 0 &&
				browser.activeTabId() !== id &&
				browser.activeTabId() !== second,
		)
		const moved = browser.activeTabId()
		const opener = moved && browser.contentsOf(moved)
		if (!moved || !opener || (yield* opener.run("document.querySelector('h1').textContent")) !== "WebKit")
			return yield* Effect.die("Popup lost its page")
		console.log("Little Arc moved its live WebKit page into Rune")
		const untilPage = (code: string) =>
			opener
				.run(code)
				.pipe(
					Effect.repeat({ schedule: Schedule.spaced(40), until: (value) => value === true }),
					Effect.timeout("5 seconds"),
				)
		const created = yield* opener.run(
			`(()=>{window.popupCheck=window.open(location.href,"check","popup,width=460,height=400");return !!window.popupCheck})()`,
		)
		if (!created) return yield* Effect.die("Missing feature-sized popup")
		yield* untilPage(
			`window.popupCheck.opener===window && window.popupCheck.document.querySelector('h1')?.textContent==="WebKit"`,
		)
		yield* opener.run("window.popupCheck.close()")
		yield* untilPage("window.popupCheck.closed")
		console.log("Popup kept its opener and closed from script")
		browser.run({ _tag: "MoveTab", id: moved, zone: "Pinned", index: 0 })
		const elsewhere = opener.url().replace("//127.0.0.1:", "//localhost:")
		yield* opener.run(
			`(()=>{const a=document.createElement("a");a.href=${JSON.stringify(elsewhere)};a.target="_blank";document.body.appendChild(a);a.click();return true})()`,
		)
		yield* wait(() => browser.state().peek?.title === "WebKit · Engine check")
		yield* check("peek-card")
		const peek = browser.window.views().find((v) => v.page.url().startsWith(elsewhere))?.page
		if (!peek) return yield* Effect.die("Missing Peek page")
		overlay.click("peek-open")
		yield* wait(
			() =>
				browser.state().peek === null &&
				browser
					.state()
					.tabs.some((t) => t.id === browser.activeTabId() && browser.contentsOf(t.id) === peek),
		)
		// Interrupt the fading Peek immediately. The next overlay must own input.
		click(newTab)
		yield* check("Search or enter URL")
		overlay.key("Escape")
		yield* wait(() => browser.state().overlay === null)
		console.log("Peek promoted the same live page and released input to the palette")
		const source = browser.activeTabId()
		const previousToolbar = toolbarId
		popup()
		yield* wait(
			() =>
				toolbarId !== previousToolbar &&
				browser.state().littleArcs.some((a) => a.title === "WebKit · Engine check"),
		)
		if (secondaryWindow === undefined || toolbarId === undefined)
			return yield* Effect.die("Missing secondary window")
		const another = documents.get(toolbarId)
		yield* wait(() => another?.find("little-arc-open") !== undefined)
		web.send({ op: "maximize", id: secondaryWindow })
		yield* wait(() => browser.state().littleArcs.length === 0 && browser.activeTabId() !== source)
		console.log("Little Arc zoom promoted its page")
		const active = browser.activeTabId()
		const promoted = active && browser.contentsOf(active)
		if (!promoted) return yield* Effect.die("Missing promoted page")
		const thumb = yield* promoted.snapshot(320)
		const capture = yield* promoted.capture
		if (
			Option.isNone(thumb) ||
			thumb.value[0] !== 0xff ||
			thumb.value[1] !== 0xd8 ||
			Option.isNone(capture) ||
			capture.value[0] !== 0x89 ||
			capture.value[1] !== 0x50
		)
			return yield* Effect.die("Expected a JPEG tab snapshot and PNG page capture")
		console.log("Native JPEG snapshot and PNG page capture passed")
		browser.run({ _tag: "OpenModCommand", ...focus, command: "sessions", detach: true })
		const detached = () =>
			[...documents.values()].find(
				(doc) => doc !== overlay && doc.find("Set completed sessions to 4") !== undefined,
			)
		yield* wait(() => !!detached())
		detached()?.click("Set completed sessions to 4")
		yield* completed(4)
		browser.run({ _tag: "RemoveMod", ...focus })
		console.log("Detached native mod window updated shared state")
	}
}).pipe(Effect.scoped, Effect.provide(runtime))

for (const signal of ["SIGTERM", "SIGINT", "disconnect"] as const) process.once(signal, transport.quit)
try {
	await Effect.runPromise(
		mainLoop.pipe(
			Effect.raceFirst(
				Effect.promise(() => exited).pipe(
					Effect.flatMap((code) =>
						code === 0 && !smoke ? Effect.void : Effect.die("Rune exited with code " + code),
					),
				),
			),
		),
	)
} finally {
	transport.quit()
	await exited
	if (process.connected) process.disconnect?.()
}
