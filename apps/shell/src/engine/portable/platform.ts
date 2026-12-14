import { Context, Effect, FiberSet, Layer, Option, Stream } from "effect"
import type { HostFeature } from "@bark/protocol"
import { Channel } from "@bark/protocol/channels"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { Desktop, DesktopFailed, type DesktopDefinition } from "@bark/engine/desktop"
import {
	type CertificateHandlers,
	Engine,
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
import { events, Event, type Transport } from "./transport.ts"
import { makeView } from "./view.ts"
import { makeDownloads } from "./downloads.ts"
import { makeQuestions } from "./questions.ts"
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
 * page uses the camera, the microphone or the location, and Picture in Picture. Of the site permissions
 * a link for another app is asked of the browser on every host. No host here shows a page's
 * notifications, so none offers them.
 */
const ENGINE_LIMITS = [
	"DevTools",
	"ViewSource",
	"SitePermissions",
	"PictureInPicture",
	"WebNotifications",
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
interface HostQuits {
	/** Whether a quit asks the guards: not one on a signal, or after the host has gone, with nobody to answer. */
	readonly asked: () => boolean
	/**
	 * How a quit went, for a host that holds the system's until it knows: `false` when a guard stopped it to
	 * ask, `true` as it goes ahead.
	 */
	readonly answered: (going: boolean) => void
}

/** The longest a quit waits for what it was asked to hold for (`Desktop.holdQuit`), as Electron's does. */
const QUIT_HOLD = "2 seconds"

/**
 * The ids of what one native channel shows: windows, the UI's own views and pages. Every id on a channel is
 * its own, so an event finds the one thing it is about. A host and the engine whose pages share its channel
 * share one; an engine on a channel of its own may count the other way (`pageIds(-1)`), so that a window can
 * stack pages of both by id.
 */
export class PageIds extends Context.Service<PageIds, { readonly next: () => number }>()("bark/PageIds") {}

/** Ids counting up from 1, or down from -1. */
export const pageIds = (step: 1 | -1 = 1) => {
	let last = 0
	return PageIds.of({ next: () => (last += step) })
}

/**
 * Every profile's site zooms (`zoom.ts`), shared by the engines of one browser: a site made another size is
 * that size in each engine's pages, and they all hear of it (`changes`).
 */
class SiteZoomStore extends Context.Service<
	SiteZoomStore,
	{
		/** A profile's session opens in one engine; another's open of the same profile shares its zooms. */
		readonly open: (profile: string, lasting: boolean) => SiteZooms
		/** An engine's session of the profile closed: once all have, what would not outlive them goes. */
		readonly close: (profile: string) => void
		/** A site of a profile was given another size. */
		readonly changes: (listener: (profile: string, site: string) => void) => () => void
	}
>()("bark/SiteZoomStore") {}

/** The zoom store of a browser whose profiles are in `root`, kept on disk only when `persistent`. */
const siteZoomStore = (root: string, persistent: boolean) => {
	const zooms = makeSiteZooms(persistent ? siteZoomFile(root) : undefined)
	const listeners = new Set<(profile: string, site: string) => void>()
	const open = new Map<string, number>()
	return SiteZoomStore.of({
		open: (profile, lasting) => {
			open.set(profile, (open.get(profile) ?? 0) + 1)
			const sites = zooms.open(profile, lasting)
			return {
				of: sites.of,
				site: sites.site,
				set: (url, zoom) => {
					const site = sites.site(url)
					const moved = sites.set(url, zoom)
					if (moved && site !== undefined) for (const listener of listeners) listener(profile, site)
					return moved
				},
			}
		},
		close: (profile) => {
			const left = (open.get(profile) ?? 1) - 1
			if (left > 0) return void open.set(profile, left)
			open.delete(profile)
			zooms.close(profile)
		},
		changes: (listener) => {
			listeners.add(listener)
			return () => void listeners.delete(listener)
		},
	})
}

/** What a host's own desktop does in place of this one's stand-ins (`portableHost`). */
export type HostAppearance = Partial<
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
		| "downloadFinished"
	>
> & { readonly downloads?: string; readonly quits?: HostQuits }

/**
 * The native host of a browser on this platform: its windows, the UI's own views, the desktop, and the ids
 * and site zooms its engines share (`PageIds`, `SiteZoomStore`). It owns the channel's lifetime: closing it
 * quits the native process. Pages are an engine's (`portableEngine`).
 *
 * `appearance` is what the host's own desktop does in place of this one's stand-ins, what else it lacks
 * (`unsupported`, added to what this desktop never has), the folder its `downloads` go to when that is not
 * one inside `root`, and how its own `quits` come here, when they do. With `persistent`, site zooms are kept
 * on disk.
 */
export const portableHost = (
	transport: Transport,
	root: string,
	persistent = false,
	appearance?: HostAppearance,
) =>
	Layer.effectContext(
		Effect.gen(function* () {
			const runFork = yield* FiberSet.makeRuntime()
			const ids = pageIds()
			const views = new Map<number, ReturnType<typeof makeView>>()
			const windows = new Map<number, (event: Event) => void>()
			const messages = events<{ channel: string; message: PageMessage }>()
			/** The app stopped being the active one (`Desktop.resigned`). */
			const resigned = events<void>()
			const resources = new Map<string, (request: Request) => Effect.Effect<Response>>()
			const createUi = () => {
				const id = ids.next()
				const entry = makeView(
					transport,
					id,
					null,
					(channel, message) => messages.emit({ channel, message }),
					() => views.delete(id),
				)
				views.set(id, entry)
				transport.send({ op: "create", id, profile: null, store: null })
				return entry.view
			}
			const receive = Event.matchOrElse(
				{
					Resigned: () => resigned.emit(undefined),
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
					windows.get(event.id)?.(event)
					views.get(event.id)?.receive(event)
				},
			)
			const stop = transport.listen(receive)
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					stop()
					for (const { view } of views.values()) view.page.close()
					transport.quit()
				}),
			)
			const ui = UiHost.of({
				createUiView: createUi,
				loadUi: (view, query) => views.get(view.page.id)?.loadUi(query),
				serveUi: (scheme, handler) => resources.set(scheme, handler),
				messages: (channel) =>
					messages.stream.pipe(
						Stream.filter((event) => event.channel === channel),
						Stream.map((event) => event.message),
					),
			})
			let focused: HostWindow | undefined
			const windowHost = WindowHost.of({
				focusedWindow: () => focused,
				hasFocus: () => focused !== undefined,
				createWindow: (options) => {
					const id = ids.next()
					const bus = events<WindowEvent>()
					const shown: View[] = []
					let bounds = { x: 0, y: 0, ...options.size }
					let visible = false
					let closed = false
					let full = false
					let minimized = false
					const guards: Array<() => boolean> = []
					const closing: Array<() => void> = []
					const resizing: Array<() => void> = []
					const stack = () =>
						transport.send({ op: "stack", id, pages: shown.map((v) => v.page.id) })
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
							const at = shown.indexOf(view)
							if (at >= 0) shown.splice(at, 1)
							shown.splice(index ?? shown.length, 0, view)
							stack()
						},
						removeView: (view) => {
							const at = shown.indexOf(view)
							if (at >= 0) {
								shown.splice(at, 1)
								stack()
							}
						},
						views: () => [...shown],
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
						setTranslucent: () => {},
						translucency: () => "Unsupported",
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
								const page = shown.find((view) => views.has(view.page.id))?.page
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
				resourcesPath: root,
				isPackaged: false,
				version: "dev",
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
				pixels: () => Option.none(),
				guardQuit: (guard) => void quitGuards.push(guard),
				beforeQuit: (listener) => void beforeQuit.push(listener),
				willQuit: (listener) => void willQuit.push(listener),
				holdQuit: (work) => void held.push(work),
				quit,
				isDefaultBrowser: appearance?.isDefaultBrowser ?? Effect.succeed(false),
				makeDefaultBrowser: appearance?.makeDefaultBrowser ?? Effect.succeed(false),
				defaultBrowserRoute: appearance?.defaultBrowserRoute ?? "Direct",
			})
			return Context.make(WindowHost, windowHost).pipe(
				Context.add(UiHost, ui),
				Context.add(Desktop, desktop),
				Context.add(PageIds, ids),
				Context.add(SiteZoomStore, siteZoomStore(root, persistent)),
			)
		}),
	)

/**
 * One engine's pages and sessions over `transport`, which carries only what is this engine's: its pages'
 * events, its downloads and its questions (`downloads.ts`, `questions.ts`). Its pages take ids from the
 * `PageIds` it is given and their zooms from the `SiteZoomStore`, both the host's (`portableHost`) unless
 * provided otherwise. Closing it closes its pages, and leaves the native process to the host.
 *
 * With `persistent`, a profile's persistent session keeps its website data on disk under `root`
 * (`storeIdOf`); otherwise every session's data is in memory, gone when the app quits.
 */
export const portableEngine = (transport: Transport, root: string, persistent = false) =>
	Layer.effect(
		Engine,
		Effect.gen(function* () {
			const runFork = yield* FiberSet.makeRuntime()
			const ids = yield* PageIds
			const zooms = yield* SiteZoomStore
			const pages = new Map<number, ReturnType<typeof makeView>>()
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
			/** Each open session's zooms. */
			const siteZooms = new Map<string, SiteZooms>()
			// A site made another size, in this engine or another, is that size in every page of the profile on it.
			const unzoom = zooms.changes((profile, site) => {
				for (const [id, entry] of pages)
					if (
						profiles.get(id) === profile &&
						siteZooms.get(profile)?.site(entry.view.page.url()) === site
					)
						entry.resize()
			})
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
			const create = (profile: string) => {
				const id = ids.next()
				const entry = makeView(
					transport,
					id,
					profile,
					() => {},
					() => {
						pages.delete(id)
						profiles.delete(id)
						owners.get(profile)?.delete(entry.view)
					},
					siteZooms.get(profile),
				)
				pages.set(id, entry)
				profiles.set(id, profile)
				owners.get(profile)?.add(entry.view)
				transport.send({ op: "create", id, profile, store: stores.get(profile) ?? null })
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
				},
				(event) => pages.get(event.id)?.receive(event),
			)
			const stop = transport.listen(receive)
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					stop()
					unzoom()
					for (const { view } of pages.values()) view.page.close()
				}),
			)
			const features = transport.features ?? []
			return Engine.of({
				version: transport.name,
				capabilities: {
					extensions: false,
					isolatedWorlds: transport.isolatedWorlds,
					pictureInPicture: features.includes("PictureInPicture"),
					// WebKit plays protected media through FairPlay, which needs no module of its own, and neither
					// engine here has Widevine.
					widevine: "Unsupported",
					unsupported: ENGINE_LIMITS.filter((feature) => !features.includes(feature)),
				},
				processesGone: Stream.empty,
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
							owners.set(profile, new Set<View>())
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
								transport.send({ op: "retire", id: 0, profile })
							}),
					),
			})
		}),
	)

/**
 * A browser on this platform with one engine: the host (`portableHost`) and its engine's pages
 * (`portableEngine`) over one channel.
 */
export const portablePlatform = (
	transport: Transport,
	root: string,
	persistent = false,
	appearance?: HostAppearance,
) =>
	portableEngine(transport, root, persistent).pipe(
		Layer.provideMerge(portableHost(transport, root, persistent, appearance)),
	)
