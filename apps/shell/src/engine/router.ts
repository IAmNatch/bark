/**
 * Which engine a page opens in, and opening it there as one flow: decide on the engine, retire the page it
 * replaces, make the new one and hand it to its owner, bring the site's cookies into its engine, load it,
 * and wait for its first commit. Each open is a span, and its logs say the engine, the opaque profile and page, the operation and
 * how long it took; never a URL or a cookie.
 */
import {
	type EngineCapability,
	type EnginePage,
	type EngineUnavailable,
	PageEvent,
	type ViewCreationFailed,
} from "@bark/engine"
import type { EngineId } from "@bark/protocol"
import { Context, Effect, Layer, Option, Result, Stream } from "effect"
import { createHash } from "node:crypto"
import type { ProfileState } from "./profile-state.ts"
import { EngineRegistry } from "./registry.ts"
import { trialUrl } from "./trial.ts"

/** The longest a page waits for its site's cookies from another engine before it loads without them. */
const SYNC_TIMEOUT = "2 seconds"
/** The longest the first commit is waited for, to say how long it took. */
const COMMIT_TIMEOUT = "30 seconds"

export interface OpenRequest {
	readonly profile: ProfileState
	/** Where the page goes first. Only a web address brings cookies from another engine. */
	readonly url: string
	/** The engine the site, or the person, asks for; undefined for the primary. */
	readonly preferred: EngineId | undefined
	/** What the page needs of its engine: an extension's tab needs `Extensions`. */
	readonly requirements: ReadonlyArray<EngineCapability>
	/**
	 * When the page takes the place of a tab's page in another engine: that engine, and whether the old
	 * page has the site's fresher sign-in, which the new engine's cookies are then made to match.
	 */
	readonly replacing?: { readonly engine: EngineId; readonly carriesSignIn: boolean }
	/** Retires the page this one replaces, once an engine is chosen and before the new page is made. */
	readonly retire?: () => void
	/** Takes the new page in, before it loads: a tab makes it its own. */
	readonly attach: (page: EnginePage) => void
	/** Loads the page, once its cookies are in. */
	readonly load: (page: EnginePage) => void
}

export interface OpenedPage {
	readonly page: EnginePage
	/**
	 * The rest of the flow: the cookies, the load once they are in, and the first commit. Never fails. With
	 * no cookies to bring, the page loads as soon as it runs.
	 */
	readonly settle: Effect.Effect<void>
}

/** An id for the profile that says nothing of it, for logs and spans. */
const opaque = (profile: string) => createHash("sha256").update(profile).digest("hex").slice(0, 8)

export class EngineRouter extends Context.Service<
	EngineRouter,
	{
		/** The engine a page opens in, for the engine preferred and what it requires (`EngineRegistry.resolve`). */
		readonly choose: (
			preferred: EngineId | undefined,
			requirements: ReadonlyArray<EngineCapability>,
		) => Result.Result<EngineId, EngineUnavailable>
		/** Opens the page in the engine chosen for it: the page is made and attached at once, `settle` does the rest. */
		readonly open: (
			request: OpenRequest,
		) => Result.Result<OpenedPage, EngineUnavailable | ViewCreationFailed>
	}
>()("bark/EngineRouter") {
	static readonly layer = Layer.effect(
		this,
		Effect.gen(function* () {
			const registry = yield* EngineRegistry
			const primary = registry.primary.id
			return EngineRouter.of({
				choose: (preferred, requirements) =>
					Result.map(registry.resolve(preferred, requirements), (adapter) => adapter.id),
				open: (request) =>
					Result.gen(function* () {
						const { profile, url, replacing } = request
						const started = Date.now()
						const adapter = yield* registry.resolve(request.preferred, request.requirements)
						request.retire?.()
						const page = yield* profile.createPage(adapter)
						request.attach(page)
						const into = page.engine
						const web = trialUrl(url) !== undefined && profile.engines.length > 1
						// A switch with the fresher sign-in makes the new engine's cookies the old one's. Any other
						// page merges in what changed in the engines that opened the site, and in the primary's,
						// where sign-ins start.
						// Only between engines that can both carry cookies: one that cannot (Ladybird) keeps its own.
						const syncs = (
							!web
								? []
								: replacing?.carriesSignIn === true
									? [{ from: replacing.engine, mode: "Mirror" as const }]
									: [
											...new Set([
												...profile.visitorsOf(url),
												...(into === primary ? [] : [primary]),
											]),
										]
											.filter(
												(engine) =>
													engine !== into && profile.engines.includes(engine),
											)
											.map((from) => ({ from, mode: "Merge" as const }))
						).filter(({ from }) => profile.cookies.canSync(from, into))
						profile.visited(into, url)
						const operation = replacing === undefined ? "Open" : "Switch"
						const annotations = {
							engine: into,
							profile: opaque(profile.profile),
							page: page.view.page.id,
							operation,
						}
						const cookies = Effect.forEach(syncs, ({ from, mode }) =>
							profile.cookies.sync(from, into, url, mode),
						).pipe(
							Effect.timeout(SYNC_TIMEOUT),
							Effect.catch((error) =>
								Effect.logWarning("Could not bring a site's cookies into its engine").pipe(
									Effect.annotateLogs({ error: error._tag }),
								),
							),
							Effect.ensuring(Effect.sync(() => request.load(page))),
							Effect.withSpan("EngineRouter.migrate"),
						)
						const committed = page.view.page.events.pipe(
							Stream.filter(
								(event) =>
									PageEvent.$is("Navigated")(event) ||
									PageEvent.$is("Destroyed")(event) ||
									(PageEvent.$is("LoadFailed")(event) && event.mainFrame),
							),
							Stream.runHead,
							Effect.timeoutOption(COMMIT_TIMEOUT),
							Effect.map(Option.flatten),
						)
						const settle = Effect.gen(function* () {
							if (syncs.length > 0) yield* cookies
							else request.load(page)
							const event = yield* committed
							const elapsedMs = Date.now() - started
							yield* Effect.annotateCurrentSpan({ elapsedMs })
							yield* Effect.logDebug("A page's first commit").pipe(
								Effect.annotateLogs({
									outcome: Option.match(event, {
										onNone: () => "TimedOut",
										onSome: ({ _tag }) => _tag,
									}),
									elapsedMs,
								}),
							)
						}).pipe(
							Effect.annotateLogs(annotations),
							Effect.withSpan(`EngineRouter.${operation}`, { attributes: annotations }),
						)
						return { page, settle }
					}),
			})
		}),
	)
}
