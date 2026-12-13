/**
 * A profile's state across the engines it uses: a session in each, the primary's first, and what they
 * share. Clearing runs in every store the profile has, and says which failed; an engine that does not
 * declare a clear it is asked for fails it, rather than reading as cleared. Cookies are kept in step
 * between stores by `cookie-sync.ts`; local storage, IndexedDB, service workers and caches stay with each
 * engine, as nothing can carry them faithfully.
 */
import {
	type EngineAdapter,
	type EngineCapability,
	type EnginePage,
	type Session,
	type SessionFailed,
	type SessionHandlers,
	type SessionOptions,
	UnsupportedOperation,
	ViewCreationFailed,
} from "@bark/engine"
import type { EngineId, ProfileId } from "@bark/protocol"
import { Data, Effect, Result, type Scope } from "effect"
import { type CookieSync, makeCookieSync } from "./cookie-sync.ts"

/**
 * What to clear: one origin's cookies and storage, every site's (the extensions' kept), everything the
 * store has (for a profile going away), or the HTTP cache.
 */
export type ClearRequest = Data.TaggedEnum<{
	Origin: { readonly origin: string }
	AllSites: {}
	Everything: {}
	Cache: {}
}>
export const ClearRequest = Data.taggedEnum<ClearRequest>()

/** A clear failed in some of the profile's stores; the others were cleared. */
export class ClearFailed extends Data.TaggedError("ClearFailed")<{
	readonly failures: ReadonlyArray<{
		readonly engine: EngineId
		readonly error: SessionFailed | UnsupportedOperation
	}>
}> {}

export interface ProfileState {
	readonly profile: ProfileId
	/** The primary engine's session: the profile's extensions, downloads and fetches are in it. */
	readonly primary: Session
	/** The engines the profile has a session in, the primary first. */
	readonly engines: ReadonlyArray<EngineId>
	/** A page of the adapter's, in the profile's session in it. */
	readonly createPage: (adapter: EngineAdapter) => Result.Result<EnginePage, ViewCreationFailed>
	readonly clear: (request: ClearRequest) => Effect.Effect<void, ClearFailed>
	readonly cookies: CookieSync
	/** Notes that a page of `engine`'s opened on the URL's site. */
	readonly visited: (engine: EngineId, url: string) => void
	/** The engines with a page that opened on the URL's site while the profile was open. */
	readonly visitorsOf: (url: string) => ReadonlySet<EngineId>
}

/** What a store needs declared for each clear. */
const needs = ClearRequest.$match({
	Origin: (): EngineCapability => "ClearOrigin",
	AllSites: (): EngineCapability => "ClearAll",
	Everything: (): EngineCapability => "ClearAll",
	Cache: (): EngineCapability => "ClearCache",
})

/** The site syncs and visits are kept by: the host, with `www.` the same site. */
const siteOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "")

/** Opens the profile's session in each adapter available now; they close with the scope. */
export const makeProfileState = (
	adapters: ReadonlyArray<EngineAdapter>,
	options: SessionOptions,
	handlers: SessionHandlers,
): Effect.Effect<ProfileState, never, Scope.Scope> =>
	Effect.gen(function* () {
		const [first, ...rest] = adapters.filter((adapter, index) => index === 0 || adapter.isAvailable())
		if (first === undefined) return yield* Effect.die("No engine to open a profile in")
		const opened = yield* Effect.forEach([first, ...rest], (adapter) =>
			adapter.openSession(options, handlers).pipe(Effect.map((session) => ({ adapter, session }))),
		)
		const [primary] = opened
		if (primary === undefined) return yield* Effect.die("No engine to open a profile in")
		const visits = new Map<string, Set<EngineId>>()
		const clearIn = (
			{ adapter, session }: (typeof opened)[number],
			request: ClearRequest,
		): Effect.Effect<void, SessionFailed | UnsupportedOperation> =>
			adapter.capabilities.has(needs(request))
				? ClearRequest.$match(request, {
						Origin: ({ origin }) => session.clearData(origin),
						AllSites: () => session.clearSiteData,
						Everything: () => session.clearData(),
						Cache: () => session.clearCache,
					})
				: Effect.fail(new UnsupportedOperation({ engine: adapter.id, operation: needs(request) }))
		yield* Effect.annotateCurrentSpan({ engines: opened.map(({ adapter }) => adapter.id).join(",") })
		const state: ProfileState = {
			profile: options.profile,
			primary: primary.session,
			engines: opened.map(({ adapter }) => adapter.id),
			createPage: (adapter) => {
				const store = opened.find((each) => each.adapter.id === adapter.id)
				return store === undefined
					? Result.fail(new ViewCreationFailed({ engine: adapter.id, cause: "No session in it" }))
					: adapter.createPage(store.session)
			},
			// Every store is cleared, whichever fails: data left in one would outlive the others'.
			clear: (request) =>
				Effect.forEach(opened, (store) =>
					clearIn(store, request).pipe(
						Effect.result,
						Effect.map((result) => ({ engine: store.adapter.id, result })),
					),
				).pipe(
					Effect.flatMap((results) => {
						const failures = results.flatMap(({ engine, result }) =>
							Result.isFailure(result) ? [{ engine, error: result.failure }] : [],
						)
						return failures.length === 0
							? Effect.void
							: Effect.fail(new ClearFailed({ failures }))
					}),
					Effect.withSpan("ProfileState.clear", { attributes: { operation: request._tag } }),
				),
			cookies: makeCookieSync(
				opened.map(({ adapter, session }) => ({
					engine: adapter.id,
					capabilities: adapter.capabilities,
					session,
				})),
				siteOf,
			),
			visited: (engine, url) => {
				const site = siteOf(url)
				if (site === "") return
				const engines = visits.get(site) ?? new Set()
				engines.add(engine)
				visits.set(site, engines)
			},
			visitorsOf: (url) => visits.get(siteOf(url)) ?? new Set(),
		}
		return state
	}).pipe(Effect.withSpan("ProfileState.open"))
