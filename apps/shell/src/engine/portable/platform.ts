/**
 * Bark on a portable host: the browser's engine, windows, UI and desktop over two lines, one to the engine
 * that draws the pages (`PageTransport`) and one to the chrome that draws the browser (`ChromeTransport`).
 * Each of the four is a layer of its own (`portableEngine`, `windows.ts`, `ui.ts`, `desktop.ts`), over the
 * views they share (`views.ts`). What one engine does that another does not is its `EngineHooks`.
 */
import { Context, Effect, FiberSet, Layer, Stream } from "effect"
import { constVoid } from "effect/Function"
import { createHash } from "node:crypto"
import {
	type CertificateHandlers,
	Engine,
	type EngineCapabilities,
	type EngineDefinition,
	type ProcessGone,
	ExtensionInstallFailed,
	type Extensions,
	ScriptFailed,
	type Session,
	type SessionHandlers,
	SessionFailed,
	type View,
} from "@bark/engine"
import {
	ChromeTransport,
	type ChromeTransportDefinition,
	Event,
	events,
	oneLine,
	PAGE_FEATURES,
	PageTransport,
	type PageTransportDefinition,
	RequestFailed,
	type Transport,
} from "./transport.ts"
import { makePageMenus } from "./page-menu.ts"
import { portableAutomation } from "./automation.ts"
import { makeDownloads } from "./downloads.ts"
import { makeQuestions } from "./questions.ts"
import { makeSiteZooms, siteZoomFile, type SiteZooms } from "./zoom.ts"
import { cookiesForUrl, decodeCookies } from "../cookies.ts"
import { sessionFetch } from "./fetch.ts"
import { PortableHost, PortableViews } from "./views.ts"
import { portableWindows } from "./windows.ts"
import { portableUi } from "./ui.ts"
import { type HostDesktop, portableDesktop } from "./desktop.ts"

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
 * What one engine on a portable host does that another does not: the seams a new engine fills in
 * (`docs/engines.md`). Each is optional: an engine that leaves one out does without it.
 */
export interface EngineHooks {
	/** A profile's extensions, for an engine that runs them; none otherwise. */
	readonly extensions?: (profile: string) => Extensions
	/** Whether the engine plays Widevine's protected media; `Unsupported` otherwise. */
	readonly widevine?: EngineCapabilities["widevine"]
	/** What the engine says it is made of, for About Bark (`EngineDefinition.runtimeVersions`). */
	readonly runtimeVersions?: Readonly<Record<string, string>>
	/**
	 * The name of the store on disk a persistent profile keeps its website data in: the same each launch
	 * for the profile in this browser's folder (`root`), and different in another's. A hash of both,
	 * unless the engine names its stores its own way.
	 */
	readonly storeIdOf?: (root: string, profile: string) => string
	/**
	 * The engine's processes that went, for an engine that tells of more than its pages' renderers; by
	 * default, the renderer of each page whose host says it crashed (`Crash`).
	 */
	readonly processesGone?: EngineDefinition["processesGone"]
}

/**
 * Every profile's site zooms (`zoom.ts`), one store for the host: each engine's session of a profile opens
 * it, and engines beside each other share the profile's sizes and the one file they are kept in.
 */
class SiteZoomStore extends Context.Service<SiteZoomStore, ReturnType<typeof makeSiteZooms>>()(
	"bark/SiteZoomStore",
) {
	static readonly layer = Layer.effect(
		SiteZoomStore,
		Effect.gen(function* () {
			const { root, persistent } = yield* PortableHost
			return makeSiteZooms(persistent ? siteZoomFile(root) : undefined)
		}),
	)
}

/** A store's name from the folder and the profile, for an engine that has no way of its own. */
const hashedStore = (root: string, profile: string) =>
	createHash("sha256").update(`${root}\0${profile}`).digest("hex").slice(0, 32)

/**
 * The engine of a portable host (`Engine`): the pages of the engine's line, their sessions, downloads
 * and questions, and agent control's pages where the engine can be driven. What is the engine's own and
 * not every engine's comes in `hooks`.
 */
export const portableEngine = (hooks: EngineHooks = {}) =>
	Layer.effect(
		Engine,
		Effect.gen(function* () {
			const transport = yield* PageTransport
			const views = yield* PortableViews
			const { root, persistent } = yield* PortableHost
			const runFork = yield* FiberSet.makeRuntime()
			const owners = new Map<string, Set<View>>()
			/** Each session's store on disk, or `null` for one in memory. */
			const stores = new Map<string, string | null>()
			/** What each open session does with a download that starts in its profile. */
			const downloadHandlers = new Map<string, SessionHandlers["download"]>()
			const downloads = makeDownloads(
				transport,
				(profile) => downloadHandlers.get(profile),
				(id) => views.entry(id)?.view.page,
			)
			/** What each open session answers its pages. */
			const sessions = new Map<string, SessionHandlers>()
			const pageMenus = makePageMenus(transport)
			/** A page's renderer that went unasked (`Engine.processesGone`). */
			const renderersGone = events<ProcessGone>()
			const zooms = yield* SiteZoomStore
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
								for (const [id, entry] of views.entries())
									if (
										views.profileOf(id) === profile &&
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
					const page = views.entry(id)?.view.page
					const handlers = sessions.get(views.profileOf(id) ?? "")
					return page === undefined || handlers === undefined ? undefined : { page, handlers }
				},
				() => certificates,
			)
			/** A page in the profile's session, which the session closes with it. */
			const create = (profile: string) => {
				const view: View = views.create(profile, {
					store: stores.get(profile) ?? null,
					zooms: zoomsOf(profile),
					forget: () => owners.get(profile)?.delete(view),
				})
				owners.get(profile)?.add(view)
				return view
			}
			const stop = transport.listen(
				Event.matchOrElse(
					{
						Download: downloads.started,
						DownloadProgress: downloads.progressed,
						DownloadDone: downloads.ended,
						SignIn: questions.signIn,
						Certificate: questions.certificate,
						External: questions.external,
						Permission: questions.permission,
						MenuItem: pageMenus.chosen,
						// A page's own renderer, which crash recovery reloads.
						Crash: ({ id, reason }) => {
							if (views.profileOf(id) !== undefined)
								renderersGone.emit({ process: "Renderer", reason: reason ?? "crashed" })
						},
					},
					constVoid,
				),
			)
			yield* Effect.addFinalizer(() => Effect.sync(stop))
			const features = transport.features ?? []
			const storeIdOf = hooks.storeIdOf ?? hashedStore
			return Engine.of({
				version: transport.name,
				...(hooks.runtimeVersions && { runtimeVersions: hooks.runtimeVersions }),
				capabilities: {
					extensions: hooks.extensions !== undefined,
					isolatedWorlds: transport.isolatedWorlds,
					pictureInPicture: features.includes("PictureInPicture"),
					widevine: hooks.widevine ?? "Unsupported",
					unsupported: [
						...PAGE_FEATURES.filter((feature) => !features.includes(feature)),
						...(transport.drive ? [] : (["AgentControl"] as const)),
					],
				},
				processesGone: hooks.processesGone ?? renderersGone.stream,
				// Agent control's offscreen pages and scripts, on a host whose pages it can drive.
				...(transport.drive !== undefined && {
					automation: portableAutomation(
						transport,
						create,
						(page, fields) =>
							views.entry(page.id)?.agent(fields) ??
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
								extensions: hooks.extensions?.(profile) ?? noExtensions,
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
		}),
	)

/**
 * An engine on a line of its own (`line`) beside the engine of the host's page line: its own pages,
 * sessions, downloads and questions, as `portableEngine` makes them, in the host's windows. Its pages
 * count their ids the other way (`PortableViews.beside`), so a window stacks pages of both by id.
 */
export const besideEngine = (hooks: EngineHooks, line: PageTransportDefinition) =>
	portableEngine(hooks).pipe(
		Layer.provide(PortableViews.beside),
		Layer.provide(Layer.succeed(PageTransport, PageTransport.of(line))),
	)

/** What makes the browser's `Engine` on a portable host, from the host's page line and views. */
export type PortableEngine = Layer.Layer<
	Engine,
	never,
	PageTransport | PortableViews | PortableHost | SiteZoomStore
>

/**
 * The four services of a portable host (Engine, WindowHost, UiHost and Desktop) over the views they share,
 * from its two lines (`PageTransport`, `ChromeTransport`) and where it keeps things (`PortableHost`). The
 * engine is the page line's, with `hooks`, unless another is given, such as two composed (`engine/hybrid.ts`).
 */
const portableLayers = (hooks: EngineHooks = {}, desktop?: HostDesktop, engine?: PortableEngine) =>
	Layer.mergeAll(
		engine ?? portableEngine(hooks),
		portableWindows,
		portableUi,
		portableDesktop(desktop),
	).pipe(Layer.provide(Layer.merge(PortableViews.layer, SiteZoomStore.layer)))

/**
 * A portable host on a native process's line (`nativeTransport`), as the Rune host is and as the tests
 * make one over memory engines: its own engine's pages on the line's `pages`, its windows and UI on
 * `chrome`, and, when an engine is beside it, the browser's `Engine` composed of both (`engine`).
 */
export const nativeLayers = (options: {
	readonly pages: PageTransportDefinition
	readonly chrome: ChromeTransportDefinition
	readonly host: PortableHost["Service"]
	readonly hooks?: EngineHooks
	readonly desktop?: HostDesktop
	readonly engine?: PortableEngine
}) =>
	portableLayers(options.hooks, options.desktop, options.engine).pipe(
		Layer.provide(
			Layer.mergeAll(
				Layer.succeed(PageTransport, PageTransport.of(options.pages)),
				Layer.succeed(ChromeTransport, ChromeTransport.of(options.chrome)),
				Layer.succeed(PortableHost, options.host),
			),
		),
	)

/**
 * A portable host on one line (`Transport`), as the memory host and a host under test are. With
 * `persistent`, a profile's persistent session keeps its website data on disk (`EngineHooks.storeIdOf`);
 * otherwise every session's data is in memory, gone when the app quits.
 */
export const portablePlatform = (
	transport: Transport,
	root: string,
	idStep: 1 | -1 = 1,
	persistent = false,
	desktop?: HostDesktop,
	hooks?: EngineHooks,
	engine?: PortableEngine,
) =>
	portableLayers(hooks, desktop, engine).pipe(
		Layer.provide(
			Layer.merge(oneLine(transport), Layer.succeed(PortableHost, { root, persistent, idStep })),
		),
	)
