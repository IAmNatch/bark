import { Context, Deferred, Effect, FiberSet, Layer, Stream } from "effect"
import type { HostFeature } from "@bark/protocol"
import { Channel } from "@bark/protocol/channels"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { Desktop, DesktopFailed, type DesktopDefinition } from "@bark/engine/desktop"
import {
	type CertificateHandlers,
	Engine,
	type ProcessGone,
	ExtensionInstallFailed,
	type Extensions,
	type HostWindow,
	type PageMessage,
	ScriptFailed,
	type Session,
	type SessionHandlers,
	SessionFailed,
	UiHost,
	type View,
	WindowEvent,
	WindowHost,
} from "@bark/engine"
import { constVoid } from "effect/Function"
import { events, Event, RequestFailed, type Transport } from "./transport.ts"
import { portableAutomation } from "./automation.ts"
import { makeView } from "./view.ts"
import { makeDownloads } from "./downloads.ts"
import { makeQuestions } from "./questions.ts"
import { makePageMenus } from "./page-menu.ts"
import { makeSiteZooms, siteZoomFile, type SiteZooms } from "./zoom.ts"
import { cookiesForUrl, decodeCookies } from "../cookies.ts"
import { sessionFetch } from "./fetch.ts"

const noExtensions: Extensions = {
	provider: () => undefined,
	list: () => [],
	has: () => false,
	icon: () => undefined,
	activate: () => Effect.fail(new ScriptFailed({ cause: "Extensions unavailable" })),
	install: (id) => Effect.fail(new ExtensionInstallFailed({ id, cause: "Extensions unavailable" })),
	uninstall: () => {},
	changes: Stream.empty,
	popups: Stream.empty,
	sidePanels: Stream.empty,
	tabAdded: () => {},
	tabSelected: () => {},
	tabRemoved: () => {},
	menuItems: () => [],
	logs: () => [],
}

/**
 * The native website data store a profile keeps on disk: a UUID, as WebKit names its stores, the same each
 * launch for the profile in this browser's folder, and different in another's (a development profile).
 */
export const storeIdOf = (root: string, profile: string) => {
	const hex = createHash("sha256").update(`${root}\0${profile}`).digest("hex")
	// Version 4 and the RFC 4122 variant, so it parses as any other UUID.
	const variant = ((Number.parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16)
	return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

/**
 * What a page of this platform's cannot do that the UI offers (`view.ts`), unless its host's pages say
 * they can (`Transport.features`): developer tools, `view-source:` pages, asking the browser before a
 * page uses the camera, the microphone or the location, Picture in Picture, and Chrome extensions, which no
 * portable host installs yet (`docs/rune-extensions-and-agents.md`). Of the site permissions
 * a link for another app is asked of the browser on every host. No host here shows a page's
 * notifications, so none offers them.
 */
const ENGINE_LIMITS = [
	"DevTools",
	"ViewSource",
	"SitePermissions",
	"PictureInPicture",
	"WebNotifications",
	"Extensions",
] as const

/** What this desktop does only where its host says so: changing the Dock's icon (`setDockIcon`). */
const DESKTOP_LIMITS = ["AppIcon"] as const

/**
 * Everything a browser on this platform lacks when its host adds nothing (`portableLimits`), before what
 * the host itself lacks. One whose host does not send its quits here (`HostQuits`) also lacks
 * `QuitConfirmation`.
 */
export const PORTABLE_LIMITS: ReadonlyArray<HostFeature> = [...ENGINE_LIMITS, ...DESKTOP_LIMITS]

/**
 * What a browser on this platform lacks with a host whose pages do `features` (`Transport.features`), and
 * whose desktop can change the Dock's icon (`dockIcon`) or not.
 */
export const portableLimits = (
	features: ReadonlyArray<HostFeature> = [],
	dockIcon = false,
): ReadonlyArray<HostFeature> =>
	PORTABLE_LIMITS.filter((feature) => !features.includes(feature) && !(dockIcon && feature === "AppIcon"))

/**
 * A host that sends its own quits to the browser rather than quitting: ⌘Q and its menu's Quit to
 * `Browser.requestQuit`, which may ask first, and the Dock's and the system's to `Desktop.quit`. Its quits
 * are guarded (`Desktop.guardQuit`), and "Ask before quitting" works there.
 */
export interface HostQuits {
	/** Whether a quit asks the guards: not one on a signal, or after the host has gone, with nobody to answer. */
	readonly asked: () => boolean
	/**
	 * How a quit went, for a host that holds the system's until it knows: `false` when a guard stopped it to
	 * ask, `true` as it goes ahead.
	 */
	readonly answered: (going: boolean) => void
}

/** The installed app a host runs from: its version, and the folder with what it carries (the `bark` it links). */
export interface PackagedApp {
	readonly version: string
	readonly resourcesPath: string
}

/** The longest a quit waits for what it was asked to hold for (`Desktop.holdQuit`), as Electron's does. */
const QUIT_HOLD = "2 seconds"

/**
 * Owns native handles and their listeners for exactly one application lifetime. With `persistent`, a
 * profile's persistent session keeps its website data on disk (`storeIdOf`); otherwise every session's data
 * is in memory, gone when the app quits.
 *
 * `appearance` is what the host's own desktop does in place of this one's stand-ins, what else it lacks
 * (`unsupported`, added to what this desktop never has), the folder its `downloads` go to when that is
 * not one inside `root`, and how its own `quits` come here, when they do.
 */
export const portablePlatform = (
	transport: Transport,
	root: string,
	idStep: 1 | -1 = 1,
	persistent = false,
	appearance?: Partial<
		Pick<
			DesktopDefinition,
			| "appearance"
			| "appearanceChanges"
			| "nativeToasts"
			| "animateSidebar"
			| "prefersReducedMotion"
			| "isDefaultBrowser"
			| "makeDefaultBrowser"
			| "defaultBrowserRoute"
			| "setDockIcon"
			| "drawsMenus"
			| "unsupported"
			| "ask"
			| "askNow"
			| "askWithCheckbox"
			| "choose"
			| "pickFile"
			| "share"
			| "writePng"
			| "openPath"
			| "reveal"
			| "trash"
			| "thumbnail"
			| "pixels"
			| "memory"
			| "processMemory"
			| "downloadFinished"
		>
	> & {
		readonly downloads?: string
		readonly quits?: HostQuits
		/** The installed app this runs from, when it does (`PackagedApp`); otherwise a run from the workspace. */
		readonly packaged?: PackagedApp
	},
) =>
	Layer.effectContext(
		Effect.gen(function* () {
			const runFork = yield* FiberSet.makeRuntime()
			const pages = new Map<number, ReturnType<typeof makeView>>()
			const windows = new Map<number, (event: Event) => void>()
			const messages = events<{ channel: string; message: PageMessage }>()
			/** The app stopped being the active one (`Desktop.resigned`). */
			const resigned = events<void>()
			/** A page's renderer that went unasked (`Engine.processesGone`). */
			const processesGone = events<ProcessGone>()
			const resources = new Map<string, (request: Request) => Effect.Effect<Response>>()
			const uiPages = new Set<number>()
			const owners = new Map<string, Set<View>>()
			/** Each session's store on disk, or `null` for one in memory. */
			const stores = new Map<string, string | null>()
			/** What each open session does with a download that starts in its profile. */
			const downloadHandlers = new Map<string, SessionHandlers["download"]>()
			const downloads = makeDownloads(
				transport,
				(profile) => downloadHandlers.get(profile),
				(id) => pages.get(id)?.view.page,
			)
			/** What each open session answers its pages, and the profile of each page that has one. */
			const sessions = new Map<string, SessionHandlers>()
			const profiles = new Map<number, string>()
			const pageMenus = makePageMenus(transport)
			const zooms = makeSiteZooms(persistent ? siteZoomFile(root) : undefined)
			/**
			 * Each open session's zooms. A site made another size is that size in every page of the profile on
			 * it, and no other page changes.
			 */
			const siteZooms = new Map<string, SiteZooms>()
			const zoomsOf = (profile: string): SiteZooms | undefined => {
				const sites = siteZooms.get(profile)
				return (
					sites && {
						of: sites.of,
						site: sites.site,
						set: (url, zoom) => {
							const changed = sites.set(url, zoom)
							const site = sites.site(url)
							if (changed)
								for (const [id, entry] of pages)
									if (
										profiles.get(id) === profile &&
										sites.site(entry.view.page.url()) === site
									)
										entry.resize()
							return changed
						},
					}
				)
			}
			let certificates: CertificateHandlers | undefined
			const questions = makeQuestions(
				transport,
				runFork,
				(id) => {
					const page = pages.get(id)?.view.page
					const handlers = sessions.get(profiles.get(id) ?? "")
					return page === undefined || handlers === undefined ? undefined : { page, handlers }
				},
				() => certificates,
			)
			let focused: HostWindow | undefined
			let next = 0
			const create = (profile: string | null) => {
				const id = (next += idStep)
				const entry = makeView(
					transport,
					id,
					profile,
					(channel, message) => messages.emit({ channel, message }),
					() => {
						pages.delete(id)
						profiles.delete(id)
						uiPages.delete(id)
						if (profile !== null) owners.get(profile)?.delete(entry.view)
					},
					profile === null ? undefined : zoomsOf(profile),
				)
				pages.set(id, entry)
				if (profile === null) uiPages.add(id)
				else profiles.set(id, profile)
				if (profile !== null) owners.get(profile)?.add(entry.view)
				transport.send({
					op: "create",
					id,
					profile,
					store: profile === null ? null : (stores.get(profile) ?? null),
				})
				return entry.view
			}
			const receive = Event.matchOrElse(
				{
					Download: downloads.started,
					DownloadProgress: downloads.progressed,
					DownloadDone: downloads.ended,
					SignIn: questions.signIn,
					Certificate: questions.certificate,
					External: questions.external,
					Permission: questions.permission,
					Resigned: () => resigned.emit(undefined),
					MenuItem: pageMenus.chosen,
					Resource: ({ id, url }) => {
						const address = new URL(url)
						const resource = resources.get(address.protocol.slice(0, -1))
						const missing = () => transport.send({ op: "resource", id, data: "", mime: "" })
						if (!resource) return missing()
						runFork(
							Effect.gen(function* () {
								const response = yield* resource(new Request(address))
								if (!response.ok) return missing()
								const bytes = yield* Effect.promise(() => response.arrayBuffer())
								transport.send({
									op: "resource",
									id,
									mime: response.headers.get("content-type") ?? "application/octet-stream",
									data: Buffer.from(bytes).toString("base64"),
								})
							}).pipe(Effect.catchCause(() => Effect.sync(missing))),
						)
					},
				},
				(event) => {
					// A page's own renderer: WebKit's pages each have one, which crash recovery reloads.
					if (event._tag === "Crash" && pages.has(event.id))
						processesGone.emit({ process: "Renderer", reason: event.reason ?? "crashed" })
					windows.get(event.id)?.(event)
					pages.get(event.id)?.receive(event)
				},
			)
			const stop = transport.listen(receive)
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					stop()
					for (const { view } of pages.values()) view.page.close()
					transport.quit()
				}),
			)
			const features = transport.features ?? []
			const engine = Engine.of({
				version: transport.name,
				capabilities: {
					extensions: false,
					isolatedWorlds: transport.isolatedWorlds,
					pictureInPicture: features.includes("PictureInPicture"),
					// WebKit plays protected media through FairPlay, which needs no module of its own, and has no
					// Widevine.
					widevine: "Unsupported",
					unsupported: ENGINE_LIMITS.filter((feature) => !features.includes(feature)),
				},
				...(transport.runtimeVersions !== undefined && {
					runtimeVersions: transport.runtimeVersions,
				}),
				processesGone: processesGone.stream,
				// Agent control's offscreen pages and scripts, on a host whose pages it can drive.
				...(transport.drive !== undefined && {
					automation: portableAutomation(
						transport,
						create,
						(page, fields) =>
							pages.get(page.id)?.agent(fields) ??
							Effect.fail(new RequestFailed({ cause: "The page closed" })),
					),
				}),
				handleCertificates: (handlers) =>
					Effect.acquireRelease(
						Effect.sync(() => {
							certificates = handlers
						}),
						() =>
							Effect.sync(() => {
								if (certificates === handlers) certificates = undefined
							}),
					),
				createPageView: (session) => create(session.profile),
				createSession: ({ profile, storage }, handlers) =>
					Effect.acquireRelease(
						Effect.sync(() => {
							const views = new Set<View>()
							owners.set(profile, views)
							const store =
								persistent && storage === "Persistent" ? storeIdOf(root, profile) : null
							stores.set(profile, store)
							siteZooms.set(profile, zooms.open(profile, store !== null))
							downloadHandlers.set(profile, handlers.download)
							sessions.set(profile, handlers)
							const clear = (cache: boolean, origin?: string) =>
								transport.request({ op: "clear", profile, store, id: 0, origin, cache }).pipe(
									Effect.asVoid,
									Effect.mapError((cause) => new SessionFailed({ cause })),
								)
							const cookiesFor = (url: string) =>
								transport.request({ op: "cookies", profile, store, id: 0 }).pipe(
									Effect.flatMap(decodeCookies),
									Effect.map((cookies) => cookiesForUrl(cookies, url)),
									Effect.mapError((cause) => new SessionFailed({ cause })),
								)
							const session: Session = {
								profile,
								extensions: noExtensions,
								ready: Effect.void,
								clearData: (origin) => clear(false, origin),
								clearSiteData: clear(false),
								clearCache: clear(true),
								setCookie: (cookie) =>
									transport
										.request({
											op: "setCookies",
											profile,
											store,
											id: 0,
											cookies: [cookie],
										})
										.pipe(
											Effect.asVoid,
											Effect.mapError((cause) => new SessionFailed({ cause })),
										),
								cookiesFor,
								download: (url) =>
									transport.send({ op: "download", id: 0, profile, store, url }),
								// A favicon or a tint's icon, fetched with the profile's cookies from the native host.
								fetch: sessionFetch(cookiesFor),
								setPageMenu: (menu) => pageMenus.set(profile, menu),
							}
							return session
						}),
						() =>
							Effect.sync(() => {
								for (const view of owners.get(profile) ?? []) view.page.close()
								owners.delete(profile)
								stores.delete(profile)
								siteZooms.delete(profile)
								zooms.close(profile)
								downloadHandlers.delete(profile)
								sessions.delete(profile)
								pageMenus.forget(profile)
								transport.send({ op: "retire", id: 0, profile })
							}),
					),
			})
			const ui = UiHost.of({
				createUiView: () => create(null),
				loadUi: (view, query) => pages.get(view.page.id)?.loadUi(query),
				serveUi: (scheme, handler) => resources.set(scheme, handler),
				messages: (channel) =>
					messages.stream.pipe(
						Stream.filter((event) => event.channel === channel),
						Stream.map((event) => event.message),
					),
			})
			const windowHost = WindowHost.of({
				focusedWindow: () => focused,
				hasFocus: () => focused !== undefined,
				createWindow: (options) => {
					const id = (next += idStep)
					const bus = events<WindowEvent>()
					const views: View[] = []
					let bounds = { x: 0, y: 0, ...options.size }
					let visible = false
					let closed = false
					let full = false
					let minimized = false
					const guards: Array<() => boolean> = []
					const closing: Array<() => void> = []
					const resizing: Array<() => void> = []
					const stack = () =>
						transport.send({ op: "stack", id, pages: views.map((v) => v.page.id) })
					const close = () => {
						if (closed || !guards.every((guard) => guard())) return
						closing.forEach((listener) => listener())
						closed = true
						windows.delete(id)
						transport.send({ op: "close", id })
						if (focused === host) focused = undefined
						bus.end(WindowEvent.Closed())
					}
					const show = (op: "show" | "showInactive") => {
						visible = true
						transport.send({ op, id })
					}
					const host: HostWindow = {
						events: bus.stream,
						guardClose: (fn) => guards.push(fn),
						beforeClose: (fn) => closing.push(fn),
						onResize: (fn) => resizing.push(fn),
						addView: (view, index) => {
							const at = views.indexOf(view)
							if (at >= 0) views.splice(at, 1)
							views.splice(index ?? views.length, 0, view)
							stack()
						},
						removeView: (view) => {
							const at = views.indexOf(view)
							if (at >= 0) {
								views.splice(at, 1)
								stack()
							}
						},
						views: () => [...views],
						contentSize: () => bounds,
						contentBounds: () => bounds,
						setContentBounds: (rect) => {
							bounds = rect
							transport.send({ op: "frame", id, rect })
						},
						isMinimized: () => minimized,
						isFullScreen: () => full,
						setFullScreen: (value) => transport.send({ op: "fullscreen", id, value }),
						setButtonsVisible: (value) => transport.send({ op: "buttons", id, value }),
						// The host's window is always clear; this puts the desktop's blur behind it or not.
						setTranslucent: (value) => transport.send({ op: "translucent", id, value }),
						translucency: () => "Live",
						minimize: () => transport.send({ op: "minimize", id }),
						toggleMaximized: () => transport.send({ op: "maximize", id }),
						setProgress: (progress) =>
							transport.send({
								op: "dockProgress",
								id,
								shown: progress !== null,
								value: typeof progress === "number" ? progress : null,
							}),
						show: () => show("show"),
						showInactive: () => show("showInactive"),
						activate: () => show("show"),
						focus: () => transport.send({ op: "focusWindow", id }),
						close,
						isDestroyed: () => closed,
						isVisible: () => visible && !closed,
					}
					const onWindow = Event.matchOrElse(
						{
							Close: close,
							Key: ({ active }) => {
								if (active) focused = host
								else if (focused === host) focused = undefined
								bus.emit(active ? WindowEvent.Focused() : WindowEvent.Blurred())
							},
							Maximized: () => bus.emit(WindowEvent.Maximized()),
							Minimized: ({ value }) => {
								minimized = value
								if (value) bus.emit(WindowEvent.Minimized())
							},
							FullScreen: ({ value }) => {
								full = value
								bus.emit(
									full ? WindowEvent.EnteredFullScreen() : WindowEvent.LeftFullScreen(),
								)
							},
							Size: ({ width, height, x, y }) => {
								const changed = width !== bounds.width || height !== bounds.height
								bounds = { x: x ?? bounds.x, y: y ?? bounds.y, width, height }
								if (!changed) return
								resizing.forEach((listener) => listener())
							},
							Shortcut: ({ key }) => {
								const page = views.find((view) => uiPages.has(view.page.id))?.page
								if (!page) return
								messages.emit({
									channel: Channel.command,
									message: {
										page,
										fromUiDocument: true,
										fromMainFrame: true,
										payload: { _tag: "RunAction", id: key },
									},
								})
							},
						},
						constVoid,
					)
					windows.set(id, onWindow)
					transport.send({
						op: "window",
						id,
						...options.size,
						minWidth: options.minimumSize.width,
						minHeight: options.minimumSize.height,
						fullScreenable: options.fullScreenable ?? true,
						translucent: options.translucent === true,
					})
					return host
				},
			})

			const quitGuards: Array<() => boolean> = []
			const beforeQuit: Array<() => void> = []
			const willQuit: Array<() => void> = []
			const held: Array<Effect.Effect<void>> = []
			let quitting = false
			/** The quit under way has gone ahead: what it held for is done, and the host was told. */
			let gone = false
			const went = yield* Deferred.make<void>()
			const quit = () => {
				const quits = appearance?.quits
				// Another quit while one is under way starts nothing again, and is answered as that one is:
				// now, if it has gone, and otherwise when it goes, as the host holds one quit at a time.
				if (quitting) return gone ? quits?.answered(true) : undefined
				// Only a host that sends its quits here has anyone to ask: another's guard would stop
				// every quit to ask a question nothing shows.
				if (quits?.asked() && !quitGuards.every((guard) => guard())) return quits.answered(false)
				quitting = true
				for (const listener of beforeQuit) listener()
				for (const listener of willQuit) listener()
				const end = () => {
					gone = true
					quits?.answered(true)
					transport.quit()
					Deferred.doneUnsafe(went, Effect.void)
				}
				if (held.length === 0) return end()
				runFork(
					Effect.all(held, { concurrency: "unbounded", discard: true }).pipe(
						Effect.timeoutOption(QUIT_HOLD),
						Effect.ensuring(Effect.sync(end)),
					),
				)
			}
			const desktop = Desktop.of({
				path: (name) =>
					name === "downloads" ? (appearance?.downloads ?? join(root, "Downloads")) : root,
				resourcesPath: appearance?.packaged?.resourcesPath ?? root,
				isPackaged: appearance?.packaged !== undefined,
				version: appearance?.packaged?.version ?? "dev",
				appearance: appearance?.appearance ?? (() => "Light"),
				nativeToasts: appearance?.nativeToasts ?? false,
				...(appearance?.animateSidebar && { animateSidebar: appearance.animateSidebar }),
				prefersReducedMotion: appearance?.prefersReducedMotion ?? (() => false),
				appearanceChanges: appearance?.appearanceChanges ?? Stream.empty,
				resigned: resigned.stream,
				popup: () => {},
				...(appearance?.drawsMenus !== undefined && { drawsMenus: appearance.drawsMenus }),
				unsupported: [
					...(appearance?.setDockIcon ? [] : DESKTOP_LIMITS),
					...(appearance?.quits ? [] : (["QuitConfirmation"] as const)),
					...(appearance?.unsupported ?? []),
				],
				popupAppMenu: () => {},
				choose: appearance?.choose ?? (() => Effect.succeedNone),
				ask: appearance?.ask ?? ((_, box) => Effect.succeed(box.cancelButton ?? 0)),
				askNow: appearance?.askNow ?? ((_, box) => box.cancelButton ?? 0),
				askWithCheckbox:
					appearance?.askWithCheckbox ??
					((_, box) => Effect.succeed({ button: box.cancelButton ?? 0, checked: false })),
				pickFile: appearance?.pickFile ?? (() => Effect.succeedNone),
				share: appearance?.share ?? (() => {}),
				writeText: (value) => transport.send({ op: "clipboard", value, id: 0 }),
				writePng:
					appearance?.writePng ??
					(() => Effect.fail(new DesktopFailed({ cause: "Clipboard images unavailable" }))),
				openPath: appearance?.openPath ?? (() => {}),
				reveal: appearance?.reveal ?? (() => {}),
				trash:
					appearance?.trash ??
					(() => Effect.fail(new DesktopFailed({ cause: "Trash unavailable" }))),
				downloadFinished: appearance?.downloadFinished ?? (() => {}),
				setDockIcon: appearance?.setDockIcon ?? (() => false),
				thumbnail: appearance?.thumbnail ?? (() => Effect.succeedNone),
				pixels: appearance?.pixels ?? (() => Effect.succeedNone),
				...(appearance?.memory && { memory: appearance.memory }),
				...(appearance?.processMemory && { processMemory: appearance.processMemory }),
				guardQuit: (guard) => void quitGuards.push(guard),
				beforeQuit: (listener) => void beforeQuit.push(listener),
				willQuit: (listener) => void willQuit.push(listener),
				holdQuit: (work) => void held.push(work),
				quit,
				quitGone: Deferred.await(went),
				isDefaultBrowser: appearance?.isDefaultBrowser ?? Effect.succeed(false),
				makeDefaultBrowser: appearance?.makeDefaultBrowser ?? Effect.succeed(false),
				defaultBrowserRoute: appearance?.defaultBrowserRoute ?? "Direct",
			})
			return Context.make(Engine, engine).pipe(
				Context.add(WindowHost, windowHost),
				Context.add(UiHost, ui),
				Context.add(Desktop, desktop),
			)
		}),
	)
