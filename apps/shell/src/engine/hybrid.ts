/**
 * Chromium and WebKit pages in one browser. Each engine is an `Engine` of its own, an engine layer over its
 * own page line (`portableEngine`, `besideEngine`), named here as `ChromiumEngine` or `WebKitEngine`, and
 * the host (windows, UI, desktop) is the one both share. `hybridEngine` composes the two: Chromium is the
 * browser's `Engine`, and WebKit the other engine of `EngineTrial`, so the browser opens each site in the
 * engine its rule says (`site-engines.ts`) and moves a tab between them. It knows nothing of how either
 * engine reaches its pages.
 */
import { Engine, type EngineDefinition, EngineTrial, type Session, type View } from "@bark/engine"
import type { HostFeature } from "@bark/protocol"
import { Context, Effect, Exit, Layer, Stream } from "effect"
import { carryCookies } from "./cookies.ts"
import { besideEngine, type EngineHooks, type PortableEngine, portableEngine } from "./portable/platform.ts"
import type { PageTransportDefinition } from "./portable/transport.ts"

/** Chromium's pages, beside WebKit's (`hybridEngine`). */
export class ChromiumEngine extends Context.Service<ChromiumEngine, EngineDefinition>()(
	"bark/ChromiumEngine",
) {}

/** WebKit's pages, beside Chromium's (`hybridEngine`). */
export class WebKitEngine extends Context.Service<WebKitEngine, EngineDefinition>()("bark/WebKitEngine") {}

/** Runs both, and fails as the first that failed: data left in one engine would outlive the other's. */
const both = <E>(first: Effect.Effect<void, E>, second: Effect.Effect<void, E>) =>
	Effect.gen(function* () {
		const ran = yield* Effect.exit(first)
		const then = yield* Effect.exit(second)
		return yield* Exit.isFailure(ran) ? ran : then
	})

/** What neither engine does: a feature either does is offered, and a tab in the other fails it as any page would. */
const neither = (first: ReadonlyArray<HostFeature>, second: ReadonlyArray<HostFeature>) =>
	first.filter((feature) => second.includes(feature))

/**
 * Chromium as the browser's engine, with WebKit as the trial's other engine. A session is one of each,
 * paired: what concerns a profile's data (clearing it, its certificates) reaches both, and a download the
 * browser starts goes to the engine that has a page of the profile open, Chromium's first.
 */
const hybridEngine = Layer.effectContext(
	Effect.gen(function* () {
		const chromium = yield* ChromiumEngine
		const webKit = yield* WebKitEngine
		const sessions = new WeakMap<Session, { readonly chromium: Session; readonly webKit: Session }>()
		/** Chromium's views, of every session, while they are open. */
		const chromiumViews = new WeakSet<View>()
		/** Each paired session's views in Chromium, for where a download goes. */
		const opened = new WeakMap<Session, Set<View>>()
		const pairOf = (session: Session) => {
			const pair = sessions.get(session)
			// Every session the browser holds came from `createSession` here.
			if (!pair) throw new Error("A session of another engine")
			return pair
		}
		const engine = Engine.of({
			version: `${chromium.version} and ${webKit.version}`,
			runtimeVersions: { ...webKit.runtimeVersions, ...chromium.runtimeVersions },
			// Agent control drives the browser's own pages, which are Chromium's.
			...(chromium.automation !== undefined && { automation: chromium.automation }),
			capabilities: {
				extensions: chromium.capabilities.extensions && webKit.capabilities.extensions,
				isolatedWorlds: chromium.capabilities.isolatedWorlds && webKit.capabilities.isolatedWorlds,
				pictureInPicture:
					chromium.capabilities.pictureInPicture || webKit.capabilities.pictureInPicture,
				widevine: chromium.capabilities.widevine,
				unsupported: [
					...neither(
						chromium.capabilities.unsupported ?? [],
						webKit.capabilities.unsupported ?? [],
					),
					...(chromium.automation === undefined ? (["AgentControl"] as const) : []),
				],
			},
			processesGone: Stream.merge(chromium.processesGone, webKit.processesGone),
			handleCertificates: (handlers) =>
				Effect.all([chromium.handleCertificates(handlers), webKit.handleCertificates(handlers)], {
					discard: true,
				}),
			createSession: (options, handlers) =>
				Effect.gen(function* () {
					const own = yield* chromium.createSession(options, handlers)
					const web = yield* webKit.createSession(options, handlers)
					const views = new Set<View>()
					const session: Session = {
						...own,
						clearData: (origin) => both(own.clearData(origin), web.clearData(origin)),
						clearCache: both(own.clearCache, web.clearCache),
						clearSiteData: both(own.clearSiteData, web.clearSiteData),
						// A mod's page menu is in each engine's pages.
						...((own.setPageMenu !== undefined || web.setPageMenu !== undefined) && {
							setPageMenu: (menu) => {
								own.setPageMenu?.(menu)
								web.setPageMenu?.(menu)
							},
						}),
						download: (url) => {
							for (const view of views) if (view.page.isDestroyed()) views.delete(view)
							return (views.size > 0 ? own : web).download(url)
						},
					}
					sessions.set(session, { chromium: own, webKit: web })
					opened.set(session, views)
					return session
				}),
			createPageView: (session) => {
				const view = chromium.createPageView(pairOf(session).chromium)
				chromiumViews.add(view)
				opened.get(session)?.add(view)
				return view
			},
		})
		return Context.make(Engine, engine).pipe(
			Context.add(EngineTrial, {
				current: "Hybrid",
				isChromium: (view) => chromiumViews.has(view),
				createWebKit: (session) => webKit.createPageView(pairOf(session).webKit),
				carryCookies: (session, url, to, mode) => {
					const pair = pairOf(session)
					return to === "WebKit"
						? carryCookies(pair.chromium, pair.webKit, url, mode)
						: carryCookies(pair.webKit, pair.chromium, url, mode)
				},
			}),
		)
	}),
)

/** The `Engine` `layer` builds, as the engine `tag` names: how an engine is given to `hybridEngine`. */
const chromiumFrom = <E, R>(layer: Layer.Layer<Engine, E, R>) =>
	Layer.effect(ChromiumEngine, Engine).pipe(Layer.provide(layer))

/** The `Engine` `layer` builds, as `WebKitEngine`. */
const webKitFrom = <E, R>(layer: Layer.Layer<Engine, E, R>) =>
	Layer.effect(WebKitEngine, Engine).pipe(Layer.provide(layer))

/**
 * The browser's engine with WebKit's pages on the host's page line and Chromium's on a line of their own
 * beside it (`chromium`): each its own engine layer, over the one host. The Rune host makes it so, and
 * the tests make it the same way over memory lines.
 */
export const chromiumBesideWebKit = (
	webKitHooks: EngineHooks,
	chromiumHooks: EngineHooks,
	chromium: PageTransportDefinition,
): PortableEngine =>
	hybridEngine.pipe(
		Layer.provide(
			Layer.merge(
				chromiumFrom(besideEngine(chromiumHooks, chromium)),
				webKitFrom(portableEngine(webKitHooks)),
			),
		),
	)
