import { openProfile } from "./profile.ts"
import { trialUrl } from "../../../shell/src/engine/trial.ts"
import { existsSync, readFileSync, realpathSync } from "node:fs"
import { runeDocument } from "./Document.ts"
import { Done, Heard, nameOf, reading, type Reading } from "./Reader.ts"
import { pictureResources } from "./Pictures.ts"
import {
	ACTIONS,
	ModManifest,
	ShellCommand,
	actionSupported,
	type BrowserState,
	type HostFeature,
} from "@bark/protocol"
import { wordsOf } from "../Toast.ts"
import { offscreenInput } from "./offscreen.ts"
import type { Input } from "./Host.ts"
import { splitDrag } from "./SplitDrag.ts"
import { join } from "node:path"
import { homedir } from "node:os"
import { nativeDesktop, nativeSync, webPicture } from "./Desktop.ts"
import { installAppMenu } from "./app-menu.ts"
import { systemAppearance } from "./Appearance.ts"
import { paintEnvironment, themePaint } from "./Styles.ts"
import { shownTheme } from "../theme.ts"
import { Desktop } from "../../../../packages/engine/src/Desktop.ts"
import { Channel } from "@bark/protocol/channels"
import { Cause, Effect, Exit, FiberSet, Layer, Schedule, Schema, Option } from "effect"
import { spawnSync } from "node:child_process"
import {
	budget,
	crashed,
	describeExit,
	RESTART_WINDOW_MS,
	RESTARTS,
	supervise,
	type Outcome,
} from "./Supervisor.ts"
import type { ProcessExit } from "../../../shell/src/engine/process.ts"
import { parseLine, RuneLine } from "./Lines.ts"
import { bridgeFrom, ShellBridge, type BarkPreload } from "../ShellBridge.ts"
import { mountShell } from "./Shell.ts"
import { Browser } from "../../../shell/src/browser.ts"
import { serveControl } from "../../../shell/src/control/Control.ts"
import { emptyImports } from "../../../shell/src/engine/portable/empty-imports.ts"
import { developmentBrowser } from "../../../shell/src/runtime.ts"
import { MacUpdater } from "../../../shell/src/mac-updater.ts"
import { SyncHost } from "../../../shell/src/sync/vault.ts"
import { portableLayers, portableLimits } from "../../../shell/src/engine/portable/platform.ts"
import { PortableHost } from "../../../shell/src/engine/portable/views.ts"
import { WEBKIT_FEATURES, webKitEngine } from "../../../shell/src/engine/webkit/engine.ts"
import { followLaunchLinks, linkFromOtherApp, linkInbox } from "../../../shell/src/links.ts"
import {
	ChromeTransport,
	type ChromeTransportDefinition,
	PageTransport,
} from "../../../shell/src/engine/portable/transport.ts"
import { openMenuLink } from "../../../shell/src/engine/portable/links.ts"
import { webKit } from "../../../shell/src/engine/webkit/bridge.ts"
import { acceptPages, smoke } from "../../../shell/src/engine/trial/window.ts"
import { checkDownloads } from "../../../shell/src/engine/trial/downloads.ts"
import { checkPages } from "../../../shell/src/engine/trial/pages.ts"

/**
 * The installed app this runs from, when this is `Bark.app/Contents/Resources/app/main.js`
 * (`scripts/pack-rune.sh`): its version, baked in by `scripts/rune.ts`, and its resources. Run from the
 * workspace it is `undefined`, and Bark says it is "dev".
 */
const appBundle = /^(.+\.app)\/Contents\/Resources\/app$/.exec(import.meta.dirname)?.[1]
const packaged =
	appBundle === undefined
		? undefined
		: {
				version: process.env.BARK_VERSION ?? "dev",
				resourcesPath: join(appBundle, "Contents", "Resources"),
			}
/** The native process: beside the launcher in the app (`Contents/MacOS`), or where Cargo built it. */
const binary =
	appBundle === undefined
		? join(import.meta.dirname, "release/bark-rune")
		: join(appBundle, "Contents", "MacOS", "bark-rune")
const profileDirectory = (() => {
	try {
		return openProfile(smoke, packaged !== undefined)
	} catch (error) {
		// The installed app has no terminal to say it in: the native process's alert says why it goes.
		if (packaged !== undefined && error instanceof Error)
			askAtOnce(
				JSON.stringify({
					kind: "Warning",
					message: "Bark could not open your profile",
					detail: error.message,
					buttons: ["Quit"],
					defaultButton: 0,
					cancelButton: null,
					checkbox: null,
				}),
			)
		throw error
	}
})()
/**
 * What this host lacks beside what the portable platform never has: nothing. Agents drive its WebKit
 * pages (`engine/webkit/devtools.ts`, `Agent.swift`) through the control socket (`control/Control.ts`).
 */
const HOST_LIMITS: ReadonlyArray<HostFeature> = []
/** What Bark lacks here: what WebKit's pages and Rune's desktop, which changes the Dock's icon, do not do. */
const unsupported = [...portableLimits(WEBKIT_FEATURES, true), ...HOST_LIMITS]
const address = process.argv[2]
const start = address && trialUrl(address)
if (address && !start) throw new Error("Expected an HTTP or HTTPS address")
/**
 * Whether the native process runs from an app bundle, which the system can make the default browser and
 * which may name the camera and the location. Run from the workspace it is a bare executable.
 */
const bundled = existsSync(binary) && realpathSync(binary).includes(".app/Contents/")
/**
 * Links from other apps (`Links` in `Desktop.swift`), the one that launched Bark first, and those Bark's
 * own menus open in a Little Arc: each waits for the browser, through a restart too.
 */
const incoming = linkInbox()
// The links that launched the app, which its launcher heard before the native process was up
// (`native/launcher.swift`), one `open-url` or `open-file` line each.
for (const line of (process.env.BARK_LAUNCH_LINKS ?? "").split("\n")) {
	const link = linkFromOtherApp(line)
	if (link !== undefined) incoming.deliver(link)
}
delete process.env.BARK_LAUNCH_LINKS
// And those it heard once the shell had started, down the shell's standard input.
if (process.env.BARK_LAUNCH_LINKS_STDIN === "1") followLaunchLinks(process.stdin, incoming.deliver)
delete process.env.BARK_LAUNCH_LINKS_STDIN
/** What the native process last said of whether Bark is the default browser. */
let defaultBrowser = false

/** How many failures nothing else caught are logged; past it they are let go, so one that repeats does not flood. */
const MAX_STRAYS = 20
/** How many times a minute the native side is sent a whole tree after losing a patch. */
const RESYNCS = 3
/**
 * Logs a failure that escaped everything else. Until a browser is up it goes to the console; then through
 * the browser's logger, which reports it when the user shares usage (`telemetry.ts`).
 */
const logToConsole = (what: string, cause: Cause.Cause<unknown>) =>
	Effect.runSync(Effect.logError(what, cause))
let logStray = logToConsole
/** Logs how the native process went, the same way. */
const exitToConsole = (exit: ProcessExit) => console.error(describeExit(exit))
let logExit = exitToConsole
const strays = budget(MAX_STRAYS, Number.POSITIVE_INFINITY)
/** BOUNDARY: whatever was thrown or rejected with. */
const stray = (what: string, error: unknown) => {
	// A smoke run fails on one, as it always has.
	if (smoke) {
		console.error(what, error)
		process.exit(1)
	}
	if (!strays(Date.now())) return
	try {
		logStray(what, Cause.die(error))
	} catch {
		// Logging it failed too: there is nothing left to tell, and throwing here would end the process.
	}
}
process.on("uncaughtException", (error) => stray("Uncaught exception", error))
process.on("unhandledRejection", (reason) => stray("Unhandled rejection", reason))
/** Quits the browser running now without asking, saving first. */
let quitCurrent: (() => void) | undefined
/**
 * How long the person may take over macOS's question whether Bark is to be the default browser: past it
 * the native side is taken to be stuck, and Bark is not the default.
 */
const DEFAULT_BROWSER_ANSWER = "2 minutes"

/**
 * One run of the browser on a native process of its own, until the browser quits or the process goes.
 * `restarted` when the last one crashed: the browser comes back as it was saved.
 */
const launch = (restarted: boolean) =>
	Effect.gen(function* () {
		const documents = new Map<number, ReturnType<typeof runeDocument>>()
		const appearance = systemAppearance()
		/** A quit on a signal, or after the native process has gone: nobody is there to answer a question. */
		let unasked = false
		/** ⌘Q and the menu's Quit, which the browser may ask about first. */
		let askToQuit: (() => void) | undefined
		/** Every other quit: the Dock's, the system's, a signal's. */
		let leave: (() => void) | undefined
		let reduceMotion = false
		/** The native window is up and reads commands (`bark_attach`). */
		let attached = false
		let slideId = 0
		let sidebarTick: ((progress: number) => void) | undefined
		let selectAt: ((profile: boolean, index: number) => void) | undefined
		let popup: (() => void) | undefined
		/** A link chosen in a page's menu for a split or a Little Arc (`LinkMenu` in `PageEngine.swift`). */
		let openLink: ReturnType<typeof openMenuLink> | undefined
		let windowId: number | undefined
		let overlayId: number | undefined
		let toolbarId: number | undefined
		let secondaryWindow: number | undefined
		let toastProbe = ""
		/** What the native process read of a window for the smoke run, by the request's number (`Reader.swift`). */
		const axAnswers = new Map<number, string>()
		let receivedIcon = false
		const replay =
			smoke && process.env.BARK_RUNE_INPUT === "offscreen" ? offscreenInput(binary) : undefined
		let routeSplitDrag: ReturnType<typeof splitDrag> | undefined
		let input: ((event: typeof Input.Type) => boolean) | undefined
		/** Takes what the native process said that is the shell's; the rest is the page engine's. */
		const heard = (said: RuneLine) =>
			RuneLine.match(said, {
				// The native side could not read a patch, so its tree is behind this one: it gets the whole tree.
				PatchLost: () => resync(() => shell?.resync()),
				SurfaceLost: ({ id }) => resync(() => documents.get(id)?.resync()),
				CoverDrawn: ({ id }) => documents.get(id)?.coverDrawn(),
				OverlayBlur: () => {
					if (overlayId !== undefined) documents.get(overlayId)?.windowBlur()
				},
				SidebarFrame: ({ generation, time }) => {
					if (generation === slideId) sidebarTick?.(time)
				},
				SelectAt: ({ target, index }) => selectAt?.(target === "profile", index),
				Little: () => popup?.(),
				Link: ({ place, page, address }) => openLink?.(place, page, address),
				Motion: ({ reduce }) => {
					reduceMotion = reduce
				},
				Toast: ({ said }) => {
					toastProbe = said
				},
				Ax: ({ serial, answer }) => {
					axAnswers.set(serial, answer)
				},
				Appearance: ({ scheme }) => {
					// The window says how the system looks as it attaches, and reads commands from then on.
					appearance.report(scheme)
					attached = true
				},
				// The native process asks before it quits (`Leaving` in `Window.swift`). Before there is a browser
				// there is nothing to save.
				QuitAsked: () => (askToQuit ?? quitNow)(),
				Quit: () => (leave ?? quitNow)(),
				Event: ({ input: event }) => {
					if (event.surface) documents.get(event.surface)?.input(event)
					else {
						routeSplitDrag?.(event)
						input?.(event)
					}
				},
			})
		const {
			transport: web,
			exit,
			write,
			dispatch,
			ask,
		} = yield* webKit(binary, "rune", (line) => {
			const link = linkFromOtherApp(line)
			if (link !== undefined || line.startsWith("open-url ") || line.startsWith("open-file ")) {
				if (link !== undefined) incoming.deliver(link)
				return true
			}
			return Option.match(parseLine(line), {
				onNone: () => false,
				onSome: Exit.match({
					onSuccess: (said) => {
						heard(said)
						return true
					},
					onFailure: (cause) => {
						if (strays(Date.now()))
							logStray("Unreadable line from Bark's native process: " + line, cause)
						return true
					},
				}),
			})
		})

		/** Tells the native process, which may be holding the system's quit, how it went (`terminate`). */
		const answerQuit = (going: boolean) =>
			write(JSON.stringify({ op: "terminate", id: windowId, value: going }))
		/** Whether the native process answered yes; no when it could not say (`Desktop.swift`). */
		const askedYes = (request: Readonly<Record<string, unknown>>) =>
			ask(request).pipe(
				Effect.map((answer) => answer === true),
				Effect.orElseSucceed(() => false),
			)
		/** The native process was asked to go: its exit is no crash. */
		let stopped = false
		const quitNow = () => {
			answerQuit(true)
			chrome.quit()
		}
		/** The shell's own tree, for sending again (`resync`). */
		let shell: { readonly resync: () => void } | undefined
		/** A native side that keeps losing patches is not sent the tree again and again. */
		const resyncs = budget(RESYNCS, RESTART_WINDOW_MS)
		const resync = (send: () => void) => {
			if (resyncs(Date.now())) send()
			else stray("Rune keeps losing patches", new Error("No more snapshots sent this minute"))
		}
		/** What a document that failed twice does: the overlay goes, and a toast says so (`showFailure`). */
		let showFailure: (() => void) | undefined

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
					main !== undefined &&
					dispatch({ _tag: "Message", id: main, channel: Channel.command, payload }),
				onState: (listener) => {
					receiveState = listener
					return () => {
						receiveState = undefined
					}
				},
				onHistory: () => () => {},
			},
			(state) => {
				presentScheme(state)
				presentToast(state)
			},
		)
		/** The theme's scheme, which the AppKit parts Bark draws (the sidebar's blur, alerts, choosers) take. */
		let lastScheme: string | undefined
		const presentScheme = (state: BrowserState) => {
			const scheme = shownTheme(state).backdrop.scheme
			if (windowId === undefined || scheme === lastScheme) return
			lastScheme = scheme
			write(JSON.stringify({ op: "scheme", id: windowId, dark: scheme === "Dark" }))
		}
		let lastToast = ""
		let leaving = false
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
			// The toast's own colours on the web (`.toast-pill`): the theme's inks on the site surface.
			const paint = themePaint(paintEnvironment(state))
			const next = JSON.stringify({
				...base,
				serial: toast.id,
				zoom: toast.zoom ?? null,
				text,
				glyph,
				dark: paint.scheme === "dark",
				failed: toast.kind === "WindowFailed",
				ink: paint["ink-text"],
				muted: paint["ink-muted"],
				accent: paint["ink-accent"],
				palette: paint["ink-palette"],
				top: paint.sheet,
				bottom: paint["sheet-end"],
				rim: paint.rim,
				edge: paint.edge,
			})
			if (next !== lastToast) write(next)
			lastToast = next
			leaving = false
		}
		/** What runs for as long as this run does, and stops with it. */
		const runFork = yield* FiberSet.makeRuntime()
		const pictures = pictureResources(
			(id, url) => dispatch({ _tag: "Resource", id, url }),
			(id, url, side) =>
				runFork(
					Effect.map(webPicture(ask, url, side), (png) =>
						pictures.receive(
							id,
							"image/png",
							Option.getOrElse(png, () => ""),
						),
					),
				),
		)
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
		/**
		 * Rune's chrome (`ChromeTransport`): the window, the shell drawn in it, the documents over it and what
		 * else AppKit draws of the browser. It shares the native process's line with WebKit's pages, but no
		 * page's command comes here, and none of these goes to WebKit.
		 */
		const chrome: ChromeTransportDefinition = {
			listen: web.listen,
			// The app goes: the native process is asked to, and its exit is no crash.
			quit() {
				stopped = true
				web.quit()
			},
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
						// A shortcut of an action this host cannot run stays the page's key.
						const shortcuts = Object.fromEntries(
							ACTIONS.flatMap(({ id, shortcut }) =>
								shortcut && actionSupported(id, { unsupported }) ? [[shortcut, id]] : [],
							),
						)
						return write(JSON.stringify({ ...cmd, shortcuts }))
					} else if (smoke) secondaryWindow = cmd.id
				}
				if (cmd.op === "create") {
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
								pictures.stream((patch) =>
									write("surface " + id + " " + JSON.stringify(patch)),
								),
								(view, error) => {
									stray("Rune document " + view + " failed", error)
									showFailure?.()
								},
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
					// The shell has no view of its own to focus: its keys arrive through the window's.
					if (cmd.op === "focus" && windowId !== undefined)
						write(JSON.stringify({ op: "focusShell", id: windowId }))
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
				write(JSON.stringify(cmd))
			},
		}
		const runtime = developmentBrowser(
			"about:blank",
			smoke ? emptyImports : undefined,
			incoming,
			MacUpdater,
		).pipe(
			// Bark Sync's folder and its key in the Keychain (`Desktop.swift`). A smoke run asks no one.
			Layer.provide(smoke ? Layer.empty : Layer.succeed(SyncHost, nativeSync(ask))),
			Layer.provideMerge(
				portableLayers(webKitEngine, {
					...(packaged && { packaged }),
					// A smoke run asks no one anything: it keeps the stand-ins.
					...(!smoke && {
						...nativeDesktop(write, ask, askAtOnce),
						// With someone to ask, the browser decides each quit (`Leaving` in `Window.swift`).
						quits: { asked: () => !unasked, answered: answerQuit },
					}),
					// The menus AppKit would pop up are drawn by Rune, as a tab's is.
					drawsMenus: true,
					unsupported: HOST_LIMITS,
					// A profile of its own choosing (a smoke run's, a test's) keeps its downloads to itself.
					...(process.env.BARK_PROFILE_DIR === undefined && {
						downloads: join(homedir(), "Downloads"),
					}),
					nativeToasts: true,
					// A bundle asks the system, which asks the person; a bare executable cannot be a browser, and
					// opens the settings where one is chosen.
					defaultBrowserRoute: bundled ? "Direct" : "Settings",
					// The native process reads nothing until its window is up, and the browser asks as it starts:
					// until then the last answer stands, and the browser asks again as its window takes the focus.
					isDefaultBrowser: Effect.suspend(() =>
						attached
							? askedYes({ op: "isDefaultBrowser", id: 0 }).pipe(
									Effect.timeoutOrElse({
										duration: "3 seconds",
										orElse: () => Effect.succeed(false),
									}),
									Effect.tap((yes) =>
										Effect.sync(() => {
											defaultBrowser = yes
										}),
									),
								)
							: Effect.succeed(defaultBrowser),
					),
					// macOS asks the person, who takes their time; one that never answers is no default browser.
					makeDefaultBrowser: askedYes({ op: "makeDefaultBrowser", id: 0 }).pipe(
						Effect.timeoutOption(DEFAULT_BROWSER_ANSWER),
						Effect.asVoid,
					),
					setDockIcon: (path) => {
						if (!existsSync(path)) return false
						write(JSON.stringify({ op: "dockIcon", id: 0, value: path }))
						return true
					},
					prefersReducedMotion: () => reduceMotion,
					animateSidebar(duration, move) {
						const generation = ++slideId
						const clock = (ms: number) =>
							write(
								JSON.stringify({
									op: "sidebarClock",
									id: windowId,
									generation,
									duration: ms,
								}),
							)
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
					appearance: appearance.current,
					appearanceChanges: appearance.changes,
				}).pipe(
					Layer.provide(
						Layer.mergeAll(
							Layer.succeed(PageTransport, PageTransport.of(web)),
							Layer.succeed(ChromeTransport, ChromeTransport.of(chrome)),
							Layer.succeed(PortableHost, {
								root: profileDirectory,
								persistent: !smoke,
								idStep: 1,
							}),
						),
					),
				),
			),
		)
		/** Done once the browser's quit has gone ahead, saving what it was held for (`Desktop.quitGone`). */
		let quitGone: Effect.Effect<void> = Effect.void
		const mainLoop = Effect.gen(function* () {
			const browser = yield* Browser
			const desktop = yield* Desktop
			// The socket agents and the `bark` command connect to, while agent control is on.
			yield* serveControl
			// The menu bar's menus, which follow the browser (`app-menu.ts`).
			yield* installAppMenu(write)
			// From here what nothing else caught is logged in the browser, which reports it as it does its own
			// errors, when the user shares usage (`telemetry.ts`).
			const runFork = Effect.runForkWith(yield* Effect.context<never>())
			logStray = (what, cause) => void runFork(Effect.logError(what, cause))
			logExit = (exit) =>
				void runFork(
					Effect.logError(describeExit(exit)).pipe(
						Effect.annotateLogs({ code: exit.code ?? "none", signal: exit.signal ?? "none" }),
					),
				)
			showFailure = () => {
				browser.run(ShellCommand.cases.CloseOverlay.make({}))
				browser.showToast("WindowFailed")
			}
			leave = desktop.quit
			quitGone = desktop.quitGone
			// A smoke run has nobody to answer "Quit Bark?".
			askToQuit = smoke ? desktop.quit : browser.requestQuit
			selectAt = (profile, index) => {
				if (profile) browser.selectProfileAt(index)
				else browser.selectTabAt(index)
			}
			openLink = openMenuLink(browser, incoming.deliver)
			popup = () => {
				const id = browser.activeTabId()
				const url = id && browser.contentsOf(id)?.url()
				if (url && /^https?:/.test(url)) incoming.deliver(url)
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
			// The window says how the system looks as it attaches, before it can draw anything: the first
			// picture is in the right scheme, rather than Light until the report comes.
			yield* appearance.known
			shell = input = yield* mountShell(
				(patch) => {
					write((patch.snapshot ? "snapshot " : "patch ") + JSON.stringify(patch))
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
							patch.put.find((item) => item.attrs.class?.split(" ").includes("new-tab"))?.id ??
							newTab
						button =
							patch.put.find((item) => item.attrs.label === "WebKit · Engine check")?.id ??
							button
						rows = patch.put.find((item) => item.attrs.virtual)?.children.length ?? rows
					}
				},
				import.meta.dirname,
			).pipe(Effect.provideService(ShellBridge, bridge))
			if (process.env.BARK_TRIAL_SMOKE !== "1") {
				// A browser started again after a crash has its tabs back, the address among them.
				if (start && !restarted) {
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
				// The intro may be past Building by the time the shell is up: it is looked for among the phases
				// it has been in, not only the one it is in.
				yield* wait(() => welcome.introReached("Building"))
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
					const played = welcome.introMark()
					browser.runUserAction("PlayIntro", "Ui")
					yield* wait(() => welcome.introReached("Building", played))
					if (run % 2 === 0) welcome.key("Escape")
					else yield* wait(() => welcome.introPhase() === "Opening")
					yield* wait(() => welcome.introPhase() === "")
					const shown = welcome.introMark()
					browser.runUserAction("ShowOnboarding", "Ui")
					yield* wait(() => welcome.introReached("Building", shown))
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
				yield* checkDownloads(page)
				// A press on a page needs the window on screen, as a sheet over it does.
				yield* checkPages(
					page,
					replay
						? undefined
						: (target, x, y, keys) =>
								write(JSON.stringify({ op: "testClick", id: target.id, x, y, ...keys })),
				)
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
				const surface = overlayId
				if (!overlay || surface === undefined || !newTab)
					return yield* Effect.die("Missing Rune overlay or New Tab button")
				// The window as a screen reader meets it, read back through AppKit's accessibility API.
				let asked = 0
				const ax = (request: Readonly<Record<string, unknown>>) =>
					Effect.gen(function* () {
						const serial = ++asked
						write(JSON.stringify({ id: windowId, ...request, serial }))
						yield* wait(() => axAnswers.has(serial))
						const answer = axAnswers.get(serial) ?? ""
						axAnswers.delete(serial)
						return answer
					})
				/** Reads `window` until a reader meets what `check` asks: a tree follows its frame. */
				const meets = (check: (now: Reading) => void, window = windowId) =>
					ax({ op: "axRead", id: window }).pipe(
						Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Heard))),
						Effect.map(reading),
						Effect.tap((now) =>
							Effect.try({
								try: () => check(now),
								catch: (cause) => (cause instanceof Error ? cause.message : String(cause)),
							}),
						),
						Effect.retry({ schedule: Schedule.spaced(50), times: 60 }),
						Effect.orDie,
					)
				/** Does to the overlay's part `key` what a reader does, through the element AppKit hands it. */
				const act = (key: number | undefined, action: string, value?: string) =>
					ax({ op: "axAct", surface, key: String(key), action, value }).pipe(
						Effect.flatMap(Schema.decodeEffect(Schema.fromJsonString(Done))),
						Effect.flatMap(({ done }) =>
							done ? Effect.void : Effect.die("A reader could not " + action + " node " + key),
						),
					)
				const check = (name: string) =>
					wait(() => overlay.find(name) !== undefined).pipe(
						Effect.tap(() => Effect.sync(() => overlay.check(name))),
						Effect.tapError(() =>
							Effect.sync(() => console.error("Missing native control", name)),
						),
					)
				const dismiss = () =>
					Effect.gen(function* () {
						browser.run(ShellCommand.cases.CloseOverlay.make({}))
						yield* wait(
							() =>
								browser.state().overlay === null &&
								overlay.find("palette-input") === undefined,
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
				// The find bar covers a corner of the page: a reader has its field, and still the rest.
				yield* meets((now) => {
					now.part(surface, overlay.find("Find in page"), { role: "AXTextField", focused: true })
					// The window's own tree comes a frame after a reader first asks for it: wait for its buttons.
					if (!now.shell.some((part) => part.role === "AXButton") || now.pages.length === 0)
						throw new Error("The find bar hid the window from a reader")
				})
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
				if (browser.state().toast?.id !== before?.id)
					return yield* Effect.die("Zoom restarted its entrance")
				console.log("Native zoom", toastProbe)
				// With nothing open a reader meets the shell, then the page, and the toast while it shows.
				yield* meets((now) => {
					now.closed(surface)
					if (
						!now.met.some(
							(part) => part.role === "AXStaticText" && nameOf(part)?.startsWith("Zoom"),
						)
					)
						throw new Error("A reader does not meet the toast")
				})
				click(newTab)
				yield* check("Search or enter URL")
				yield* wait(() => toastProbe === "hidden")
				// The palette is a sheet: its field has the keyboard, its rows are read, nothing behind is.
				const field = overlay.find("Search or enter URL")
				yield* meets((now) => {
					now.modal(surface)
					now.part(surface, field, { role: "AXTextField", name: "Search or enter URL" })
					// The field keeps the keyboard. While it highlights a row it names that row as its active
					// descendant, and AccessKit then says the row is focused, as a browser does for a combobox,
					// so that a reader speaks each row the arrow keys reach.
					const focused = now.of(surface).find((each) => each.id === now.focused?.id)
					if (
						focused?.id !== String(field) &&
						!(focused?.role === "AXStaticText" && focused.selected)
					)
						throw new Error("Neither the palette's field nor its highlighted row is focused")
					now.part(surface, overlay.find("Results"), { role: "AXList", name: "Results" })
					if (!nameOf(now.part(surface, overlay.find("palette-row"), { role: "AXStaticText" })))
						throw new Error("A palette row has no name")
				})
				yield* act(field, "value", "ax.test")
				yield* wait(() => overlay.find("ax.test") !== undefined)
				yield* act(field, "value", "")
				yield* wait(() => overlay.find("ax.test") === undefined)
				console.log("A screen reader met the palette, alone, and typed in its field")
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
				yield* meets((now) => now.closed(surface))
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
				yield* meets((now) => {
					now.modal(surface)
					now.part(surface, overlay.find("new-menu"), { role: "AXMenu", name: "New" })
					if (!nameOf(now.part(surface, overlay.find("new-menu-row"), { role: "AXMenuItem" })))
						throw new Error("A menu item has no name")
				})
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
					() =>
						overlay.find("bark-menu") === undefined && overlay.find("site-popover") !== undefined,
				)
				overlay.click("site-backdrop")
				yield* wait(() => browser.state().overlay === null)
				browser.runUserAction("ShowSettings", "Ui")
				yield* check("settings")
				yield* check("settings-select")
				// Settings is a sheet too. A reader finds its sections and a switch, and works the switch.
				const toggle = overlay.find("Show sidebar")
				yield* meets((now) => {
					now.modal(surface)
					now.part(surface, overlay.find("Appearance"), {
						role: "AXRadioButton",
						subrole: "AXTabButton",
						name: "Appearance",
					})
					now.part(surface, toggle, {
						role: "AXCheckBox",
						subrole: "AXSwitch",
						name: "Show sidebar",
					})
				})
				yield* act(toggle, "press")
				yield* wait(() => !browser.state().sidebarVisible)
				yield* act(toggle, "press")
				yield* wait(() => browser.state().sidebarVisible && !sidebarTick)
				overlay.key("Escape")
				yield* wait(() => browser.state().overlay === null)
				yield* meets((now) => now.closed(surface))
				console.log("Nested menu, site controls and Settings passed, for a screen reader too")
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
						join(
							import.meta.dirname,
							"../../../../packages/mod-ui/examples/focus/bark.focus.bark.json",
						),
						"utf8",
					),
				)
				const profile = browser.state().activeProfileId
				const focus = { profile, id: manifest.id }
				const completed = (n: number) =>
					wait(() =>
						browser
							.state()
							.mods.some((m) => m.manifest.id === manifest.id && m.shared === String(n)),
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
				yield* check("Actions")
				overlay.click("Actions")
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
				const little = toolbarId
				// A Little Arc is a window of its own: its toolbar, then its page.
				yield* meets((now) => {
					now.part(little, toolbar.find("little-arc-open"), { role: "AXButton" })
					if (now.pages.length === 0)
						throw new Error("A reader does not reach the Little Arc's page")
				}, secondaryWindow)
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
				if (
					!moved ||
					!opener ||
					(yield* opener.run("document.querySelector('h1').textContent")) !== "WebKit"
				)
					return yield* Effect.die("Popup lost its page")
				console.log("Little Arc moved its live WebKit page into Rune")
				const untilPage = (code: string) =>
					opener.run(code).pipe(
						Effect.repeat({
							schedule: Schedule.spaced(40),
							until: (value) => value === true,
						}),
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
				// Peek frames a page over the window: a reader has the frame's buttons and that page alone.
				yield* meets((now) => {
					now.modal(surface)
					now.part(surface, overlay.find("peek-open"), { role: "AXButton" })
					if (now.pages.length !== 1)
						throw new Error("A reader meets " + now.pages.length + " pages in Peek")
				})
				const peek = browser.window.views().find((v) => v.page.url().startsWith(elsewhere))?.page
				if (!peek) return yield* Effect.die("Missing Peek page")
				overlay.click("peek-open")
				yield* wait(
					() =>
						browser.state().peek === null &&
						browser
							.state()
							.tabs.some(
								(t) => t.id === browser.activeTabId() && browser.contentsOf(t.id) === peek,
							),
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
				chrome.send({ op: "maximize", id: secondaryWindow })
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
		}).pipe(
			// What fails once the browser is up is reported as its own errors are (`telemetry.ts`).
			Effect.tapCause((cause) =>
				Cause.hasInterruptsOnly(cause)
					? Effect.void
					: Effect.logError("Bark's browser failed", cause),
			),
			Effect.scoped,
			Effect.provide(runtime),
		)

		/** Quits without a question, saving first when there is a browser to save. */
		const quitUnasked = () => {
			unasked = true
			;(leave ?? quitNow)()
		}
		quitCurrent = quitUnasked
		// The documents are this run's: they go with it.
		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				for (const doc of documents.values()) doc.dispose()
			}),
		)
		yield* Effect.addFinalizer(() => Effect.sync(chrome.quit))
		return yield* mainLoop.pipe(
			Effect.map((): Outcome => ({ _tag: "Quit" })),
			Effect.raceFirst(
				exit.pipe(
					Effect.flatMap((gone) =>
						Effect.gen(function* () {
							// Gone without being asked to: a crash, reported in the browser before it saves and goes.
							const crash = !stopped && crashed(gone)
							if (crash) logExit(gone)
							// However the native process went, what the browser saves on a quit is saved, and what
							// the quit holds for (the crash's report among it) is sent before this run ends.
							quitUnasked()
							yield* Effect.suspend(() => quitGone)
							if (smoke) return yield* Effect.die(describeExit(gone))
							return crash
								? { _tag: "Crashed" as const, exit: gone }
								: { _tag: "Quit" as const }
						}),
					),
				),
			),
		)
	}).pipe(
		Effect.scoped,
		Effect.ensuring(
			Effect.sync(() => {
				quitCurrent = undefined
				// The browser is gone: until the next is up, what escapes goes to the console.
				logStray = logToConsole
				logExit = exitToConsole
			}),
		),
	)

/** The native process's alert for `askNow`, which blocks until it is answered: what it printed. */
function askAtOnce(alert: string) {
	const asked = spawnSync(binary, ["--ask", alert], { encoding: "utf8" })
	return asked.status === 0 ? asked.stdout : undefined
}

/** Whether Bark is quitting for good: a signal, or the launcher gone. Nothing is started again. */
let stopping = false
for (const signal of ["SIGTERM", "SIGINT", "disconnect"] as const)
	process.once(signal, () => {
		stopping = true
		quitCurrent?.()
	})
const restarts = budget(RESTARTS, RESTART_WINDOW_MS)
const ran = await Effect.runPromiseExit(
	supervise(
		launch,
		(exit, restarting) =>
			Effect.sync(() =>
				console.error(
					describeExit(exit) +
						(restarting
							? "\nStarting Bark's window again."
							: stopping
								? ""
								: "\nIt keeps crashing, so Bark quits."),
				),
			),
		(now) => !stopping && restarts(now),
	),
)
if (Exit.isFailure(ran)) {
	// The browser could not start, or failed: said on the console, and by an alert in the installed app,
	// which has no terminal. What failed once it was up was reported in it too (`mainLoop`).
	logToConsole("Bark failed", ran.cause)
	if (packaged !== undefined && !smoke)
		askAtOnce(
			JSON.stringify({
				kind: "Warning",
				message: "Bark quit unexpectedly",
				detail: Cause.pretty(ran.cause).split("\n")[0] ?? "",
				buttons: ["Quit"],
				defaultButton: 0,
				cancelButton: null,
				checkbox: null,
			}),
		)
	process.exitCode = 1
} else if (ran.value !== undefined) process.exitCode = 1
if (process.connected) process.disconnect?.()
