/**
 * Chromium and WebKit pages in one Rune window. The native process that draws the window hosts both
 * (`apps/ui/native/rune/src/chromium.rs`), over the one transport: a Chromium page has a negative id and
 * every command that makes one, or asks a session of Chromium's, names the engine (`EngineTag`).
 *
 * Chromium is the browser's `Engine`, and WebKit the other engine of `EngineTrial`, so the browser opens
 * each site in the engine its rule says (`site-engines.ts`) and moves a tab between them.
 */
import { Engine, type Session } from "@bark/engine"
import { Context, Effect, Exit, Layer } from "effect"
import { join } from "node:path"
import { carryCookies } from "../cookies.ts"
import { portablePlatform } from "../portable/platform.ts"
import type { Transport } from "../portable/transport.ts"
import { EngineTrial } from "../trial.ts"

/** Where Chromium keeps its profiles' data, in the browser's folder. */
export const chromiumRoot = (root: string) => join(root, "Chromium")

/**
 * The transport as Chromium's pages see it: what makes a page, or asks a session, names Chromium and the
 * folder its data is in, and only the events of its own pages (negative ids) arrive. The window, the UI
 * and the app are WebKit's platform's, as is quitting.
 */
export const chromiumTransport = (transport: Transport, root: string): Transport => ({
	...transport,
	name: "Chromium",
	isolatedWorlds: true,
	keepsPages: false,
	features: ["DevTools"],
	send: (command) =>
		transport.send(
			command.op === "create" || command.op === "retire" || command.op === "download"
				? { ...command, engine: "chromium", root }
				: command,
		),
	request: (request) =>
		transport.request(
			request.op === "clear" || request.op === "cookies" || request.op === "setCookies"
				? { ...request, engine: "chromium", root }
				: request,
		),
	listen: (listener) =>
		transport.listen((event) => {
			if (event.id < 0) listener(event)
		}),
	quit: () => {},
})

/**
 * The transport as WebKit's pages see it beside Chromium's: the events of Chromium's pages and downloads
 * (negative ids) are not theirs, and a question of one is never answered as if nobody were there to ask.
 */
export const withoutChromium = (transport: Transport): Transport => ({
	...transport,
	listen: (listener) =>
		transport.listen((event) => {
			if (event.id >= 0) listener(event)
		}),
})

/** Runs both, and fails as the first that failed: data left in one engine would outlive the other's. */
const both = <E>(first: Effect.Effect<void, E>, second: Effect.Effect<void, E>) =>
	Effect.gen(function* () {
		const ran = yield* Effect.exit(first)
		const then = yield* Effect.exit(second)
		return yield* Exit.isFailure(ran) ? ran : then
	})

/**
 * Chromium as the browser's engine over WebKit's platform (`portablePlatform`), which it needs beneath it,
 * and WebKit as the trial's other engine. `root` is the browser's folder; with `persistent`, Chromium keeps
 * each persistent profile's data on disk, as WebKit does.
 */
export const chromiumHybrid = (transport: Transport, root: string, persistent: boolean) =>
	Layer.effectContext(
		Effect.gen(function* () {
			const webKit = yield* Engine
			const chromiumFolder = chromiumRoot(root)
			// Negative ids, which WebKit's positive ones never meet.
			const chromium = Context.get(
				yield* Layer.build(
					portablePlatform(
						chromiumTransport(transport, chromiumFolder),
						chromiumFolder,
						-1,
						persistent,
					),
				),
				Engine,
			)
			const sessions = new WeakMap<Session, { readonly chromium: Session; readonly webKit: Session }>()
			const pairOf = (session: Session) => {
				const pair = sessions.get(session)
				if (!pair) throw new Error("Missing Chromium session")
				return pair
			}
			const engine = Engine.of({
				...chromium,
				version: `${chromium.version} and ${webKit.version}`,
				createSession: (options, handlers) =>
					Effect.gen(function* () {
						const own = yield* chromium.createSession(options, handlers)
						const web = yield* webKit.createSession(options, handlers)
						const session: Session = {
							...own,
							clearData: (origin) => both(own.clearData(origin), web.clearData(origin)),
							clearCache: both(own.clearCache, web.clearCache),
							clearSiteData: both(own.clearSiteData, web.clearSiteData),
						}
						sessions.set(session, { chromium: own, webKit: web })
						return session
					}),
				createPageView: (session) => chromium.createPageView(pairOf(session).chromium),
			})
			return Context.make(Engine, engine).pipe(
				Context.add(EngineTrial, {
					current: "Hybrid",
					isChromium: (view) => view.page.id < 0,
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
