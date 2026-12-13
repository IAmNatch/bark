import { Context, Effect, FiberSet, Layer, Option, Queue, Stream } from "effect"
import { Channel } from "@bark/protocol/channels"
import { createHash } from "node:crypto"
import { join } from "node:path"
import { Desktop, DesktopFailed } from "@bark/engine/desktop"
import {
	Engine,
	type EngineCapability,
	type EngineDefinition,
	ExtensionInstallFailed,
	type Extensions,
	type HostWindow,
	type PageMessage,
	ScriptFailed,
	type Session,
	SessionFailed,
	UiHost,
	type View,
	WindowEvent,
	WindowHost,
} from "@bark/engine"
import { constVoid } from "effect/Function"
import { events, Event, type Transport } from "./transport.ts"
import { makeView, nativeIdOf } from "./view.ts"
import { cookiesForUrl, decodeCookies } from "../cookies.ts"
import { adapterOf, capabilitiesOf } from "../registry.ts"
import { registerSurface, type Surface } from "../surfaces.ts"
import type { EngineId } from "@bark/protocol"

/**
 * A portable host's engine as an adapter for the registry: available until its transport stops, with
 * `extra` declared beyond what the engine says of itself (`FairPlay` for WebKit), and each view it makes
 * registered with its surface when it shares a window with other engines' views.
 */
export const portableAdapter = (
	engine: EngineDefinition,
	transport: Transport,
	identity: {
		readonly id: EngineId
		readonly name: string
		readonly extra: ReadonlyArray<EngineCapability>
		/** Exactly what the engine can do, for one that does less than the portable protocol allows. */
		readonly capabilities?: ReadonlyArray<EngineCapability>
	},
	surface?: (view: View) => Surface,
) =>
	adapterOf(
		surface === undefined
			? engine
			: {
					...engine,
					createPageView: (session) => {
						const view = engine.createPageView(session)
						return registerSurface(view, surface(view))
					},
				},
		{
			id: identity.id,
			name: identity.name,
			capabilities: new Set(identity.capabilities ?? [...capabilitiesOf(engine), ...identity.extra]),
			isAvailable: () => !transport.isStopped(),
			availability: Stream.callback<boolean>((queue) =>
				Effect.acquireRelease(
					Effect.sync(() => transport.onStop(() => Queue.offerUnsafe(queue, false))),
					(stop) => Effect.sync(stop),
				),
			),
		},
	)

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
 * Owns native handles and their listeners for exactly one application lifetime. With `persistent`, a
 * profile's persistent session keeps its website data on disk (`storeIdOf`); otherwise every session's data
 * is in memory, gone when the app quits.
 */
export const portablePlatform = (transport: Transport, root: string, persistent = false) =>
	Layer.effectContext(
		Effect.gen(function* () {
			const runFork = yield* FiberSet.makeRuntime()
			const pages = new Map<number, ReturnType<typeof makeView>>()
			/** The native id of a view this platform made, which its commands name it by. */
			const nativeOf = (view: View) => nativeIdOf(view.page)
			const windows = new Map<number, (event: Event) => void>()
			const messages = events<{ channel: string; message: PageMessage }>()
			const resources = new Map<string, (request: Request) => Effect.Effect<Response>>()
			const uiPages = new Set<number>()
			const owners = new Map<string, Set<View>>()
			/** Each session's store on disk, or `null` for one in memory. */
			const stores = new Map<string, string | null>()
			let focused: HostWindow | undefined
			let next = 0
			const create = (profile: string | null) => {
				const id = ++next
				const entry = makeView(
					transport,
					id,
					profile,
					(channel, message) => messages.emit({ channel, message }),
					() => {
						pages.delete(id)
						uiPages.delete(id)
						if (profile !== null) owners.get(profile)?.delete(entry.view)
					},
				)
				pages.set(id, entry)
				if (profile === null) uiPages.add(id)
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
			const engine = Engine.of({
				version: transport.name,
				capabilities: {
					extensions: false,
					askBeforeUnload: false,
					devTools: false,
					downloads: false,
					isolatedWorlds: transport.isolatedWorlds,
					pictureInPicture: false,
					widevine: "Unsupported",
				},
				processesGone: Stream.empty,
				handleCertificates: () => Effect.void,
				createPageView: (session) => create(session.profile),
				createSession: ({ profile, storage }) =>
					Effect.acquireRelease(
						Effect.sync(() => {
							const views = new Set<View>()
							owners.set(profile, views)
							const store =
								persistent && storage === "Persistent" ? storeIdOf(root, profile) : null
							stores.set(profile, store)
							const clear = (cache: boolean, origin?: string) =>
								transport.request({ op: "clear", profile, store, id: 0, origin, cache }).pipe(
									Effect.asVoid,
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
								removeCookie: (cookie) =>
									transport
										.request({
											op: "deleteCookies",
											profile,
											store,
											id: 0,
											cookies: [cookie],
										})
										.pipe(
											Effect.asVoid,
											Effect.mapError((cause) => new SessionFailed({ cause })),
										),
								cookiesFor: (url) =>
									transport.request({ op: "cookies", profile, store, id: 0 }).pipe(
										Effect.flatMap(decodeCookies),
										Effect.map((cookies) => cookiesForUrl(cookies, url)),
										Effect.mapError((cause) => new SessionFailed({ cause })),
									),
								download: () => {},
								fetch: () =>
									Effect.fail(new SessionFailed({ cause: "Session fetch unavailable" })),
							}
							return session
						}),
						() =>
							Effect.sync(() => {
								for (const view of owners.get(profile) ?? []) view.page.close()
								owners.delete(profile)
								stores.delete(profile)
								transport.send({ op: "retire", id: 0, profile })
							}),
					),
			})
			const ui = UiHost.of({
				createUiView: () => create(null),
				loadUi: (view, query) =>
					pages
						.get(nativeOf(view) ?? Number.NaN)
						?.loadUi(
							"bark-ui://app/index.html" +
								(query ? "?" + new URLSearchParams(query).toString() : ""),
						),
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
					const id = ++next
					const bus = events<WindowEvent>()
					const views: View[] = []
					let bounds = { x: 0, y: 0, ...options.size }
					let visible = false
					let closed = false
					let full = false
					const guards: Array<() => boolean> = []
					const closing: Array<() => void> = []
					const resizing: Array<() => void> = []
					const stack = () =>
						transport.send({
							op: "stack",
							id,
							pages: views.flatMap((view) => nativeOf(view) ?? []),
						})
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
						isMinimized: () => false,
						isFullScreen: () => full,
						setFullScreen: (value) => transport.send({ op: "fullscreen", id, value }),
						setButtonsVisible: (value) => transport.send({ op: "buttons", id, value }),
						setTranslucent: () => {},
						translucency: () => "Unsupported",
						minimize: () => transport.send({ op: "minimize", id }),
						toggleMaximized: () => transport.send({ op: "maximize", id }),
						setProgress: () => {},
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
							FullScreen: ({ value }) => {
								full = value
								bus.emit(
									full ? WindowEvent.EnteredFullScreen() : WindowEvent.LeftFullScreen(),
								)
							},
							Size: ({ width, height }) => {
								bounds = { ...bounds, width, height }
								resizing.forEach((listener) => listener())
							},
							Shortcut: ({ key }) => {
								const page = views.find((view) =>
									uiPages.has(nativeOf(view) ?? Number.NaN),
								)?.page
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
					})
					return host
				},
			})

			const quitting: Array<() => void> = []
			const desktop = Desktop.of({
				path: (name) => (name === "downloads" ? join(root, "Downloads") : root),
				resourcesPath: root,
				isPackaged: false,
				version: "dev",
				appearance: () => "Light",
				prefersReducedMotion: () => false,
				appearanceChanges: Stream.empty,
				resigned: Stream.empty,
				popup: () => {},
				popupAppMenu: () => {},
				choose: () => Effect.succeedNone,
				ask: (_, box) => Effect.succeed(box.cancelButton ?? 0),
				askNow: (_, box) => box.cancelButton ?? 0,
				askWithCheckbox: (_, box) =>
					Effect.succeed({ button: box.cancelButton ?? 0, checked: false }),
				pickFile: () => Effect.succeedNone,
				share: () => {},
				writeText: (value) => transport.send({ op: "clipboard", value, id: 0 }),
				writePng: () => Effect.fail(new DesktopFailed({ cause: "Clipboard images unavailable" })),
				openPath: () => {},
				reveal: () => {},
				trash: () => Effect.fail(new DesktopFailed({ cause: "Trash unavailable" })),
				downloadFinished: () => {},
				setDockIcon: () => false,
				thumbnail: () => Effect.succeedNone,
				pixels: () => Option.none(),
				guardQuit: () => {},
				beforeQuit: (fn) => quitting.push(fn),
				willQuit: (fn) => quitting.push(fn),
				holdQuit: () => {},
				quit: () => {
					quitting.forEach((fn) => fn())
					transport.quit()
				},
				isDefaultBrowser: Effect.succeed(false),
				makeDefaultBrowser: Effect.succeed(false),
				defaultBrowserRoute: "Direct",
			})
			return Context.make(Engine, engine).pipe(
				Context.add(WindowHost, windowHost),
				Context.add(UiHost, ui),
				Context.add(Desktop, desktop),
			)
		}),
	)
