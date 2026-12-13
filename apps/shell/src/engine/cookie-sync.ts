/**
 * A profile's cookies, kept in step across its engines' stores site by site, so a sign-in made in one
 * engine holds in the other and a sign-out in one signs the other out too. Only cookies move: local
 * storage, IndexedDB, service workers and caches stay with each engine.
 *
 * Each site and pair of engines keeps a baseline: the cookies both had when they last agreed. A cookie one
 * store has and the other lacks was deleted since in the store that lacks it if the baseline has it, and is
 * new in the store that has it if it does not. Syncs of one site run one at a time. The baseline lives as
 * long as the profile's sessions; the first sync of a site in a run only adds what the target lacks.
 */
import {
	type CookieDetails,
	type EngineCapability,
	MigrationFailed,
	type Session,
	UnsupportedOperation,
} from "@bark/engine"
import type { EngineId } from "@bark/protocol"
import { Effect, Exit, Semaphore } from "effect"
import { cookieKey } from "./cookies.ts"

/** An engine's store of a profile's cookies, with what the engine declares it can do with them. */
export interface CookieStore {
	readonly engine: EngineId
	readonly capabilities: ReadonlySet<EngineCapability>
	readonly session: Pick<Session, "cookiesFor" | "setCookie" | "removeCookie">
}

/**
 * How the target's cookies for a site come to agree with the source's: `Mirror` makes them the source's
 * exactly, as when a tab moves to the target with the fresher sign-in; `Merge` brings in what is new in the
 * source and what it deleted, and keeps what is new in the target.
 */
export type SyncMode = "Mirror" | "Merge"

export interface SyncPlan {
	readonly write: ReadonlyArray<CookieDetails>
	readonly remove: ReadonlyArray<CookieDetails>
	/** The keys both stores have once the plan is carried out: the next sync's baseline. */
	readonly baseline: ReadonlySet<string>
}

/**
 * What to write into the target and delete from it. A partitioned cookie is left where it is: no engine
 * here can set one, so it is neither copied nor counted as deleted. Pure.
 */
export const planSync = (
	source: ReadonlyArray<CookieDetails>,
	target: ReadonlyArray<CookieDetails>,
	baseline: ReadonlySet<string> | undefined,
	mode: SyncMode,
): SyncPlan => {
	const shared = (cookies: ReadonlyArray<CookieDetails>) =>
		new Map(
			cookies.filter((each) => each.partitionKey === undefined).map((each) => [cookieKey(each), each]),
		)
	const from = shared(source)
	const into = shared(target)
	const known = baseline ?? new Set<string>()
	const write =
		mode === "Mirror"
			? [...from.values()]
			: [...from].flatMap(([key, cookie]) => (into.has(key) || known.has(key) ? [] : [cookie]))
	const remove = [...into].flatMap(([key, cookie]) =>
		from.has(key) || (mode === "Merge" && !known.has(key)) ? [] : [cookie],
	)
	const removed = new Set(remove.map(cookieKey))
	const after = new Set([...[...into.keys()].filter((key) => !removed.has(key)), ...write.map(cookieKey)])
	return { write, remove, baseline: new Set([...from.keys()].filter((key) => after.has(key))) }
}

const READ: ReadonlyArray<EngineCapability> = ["CookieRead"]
const WRITE: ReadonlyArray<EngineCapability> = ["CookieRead", "CookieWrite", "CookieDelete"]

/** Runs every one, and gives how many failed and the first failure. */
const everyOf = <A>(items: ReadonlyArray<A>, run: (item: A) => Effect.Effect<void, unknown>) =>
	Effect.forEach(items, (item) => Effect.exit(run(item)), { concurrency: 8 }).pipe(
		Effect.map((exits) => {
			const failures = exits.filter(Exit.isFailure)
			return { failed: failures.length, cause: failures[0]?.cause }
		}),
	)

export interface CookieSync {
	/**
	 * Brings `into`'s cookies for the URL's host in step with `from`'s. Fails, after trying every cookie,
	 * with how many could not be read, written or deleted; and at once when either engine does not declare
	 * what the sync needs.
	 */
	readonly sync: (
		from: EngineId,
		into: EngineId,
		url: string,
		mode: SyncMode,
	) => Effect.Effect<void, MigrationFailed | UnsupportedOperation>
	/** Whether both engines declare what a sync from `from` into `into` needs, so `sync` can run at all. */
	readonly canSync: (from: EngineId, into: EngineId) => boolean
}

/** `site` keys a sync's lock and baselines: syncs of one site and profile run one at a time. */
export const makeCookieSync = (
	stores: ReadonlyArray<CookieStore>,
	siteOf: (url: string) => string,
): CookieSync => {
	const locks = new Map<string, Semaphore.Semaphore>()
	const baselines = new Map<string, ReadonlySet<string>>()
	const lockOf = (site: string) => {
		const existing = locks.get(site)
		if (existing !== undefined) return existing
		const made = Semaphore.makeUnsafe(1)
		locks.set(site, made)
		return made
	}
	const missingOf = (engine: EngineId, needs: ReadonlyArray<EngineCapability>) => {
		const store = stores.find((each) => each.engine === engine)
		return needs.find((need) => store?.capabilities.has(need) !== true)
	}
	const storeOf = (engine: EngineId, needs: ReadonlyArray<EngineCapability>) => {
		const store = stores.find((each) => each.engine === engine)
		const missing = missingOf(engine, needs)
		return store === undefined || missing !== undefined
			? Effect.fail(
					new UnsupportedOperation({ engine, operation: missing ?? needs[0] ?? "CookieRead" }),
				)
			: Effect.succeed(store)
	}
	return {
		canSync: (from, into) => missingOf(from, READ) === undefined && missingOf(into, WRITE) === undefined,
		sync: (from, into, url, mode) =>
			Effect.gen(function* () {
				const source = yield* storeOf(from, READ)
				const target = yield* storeOf(into, WRITE)
				const site = siteOf(url)
				const pair = [from, into].sort().join("\0")
				const key = `${site}\0${pair}`
				const read = (store: CookieStore) =>
					store.session.cookiesFor(url).pipe(
						Effect.mapError(
							(cause) =>
								new MigrationFailed({
									from,
									to: into,
									operation: "Read",
									failed: 0,
									cause: { engine: store.engine, cause },
								}),
						),
					)
				yield* lockOf(site).withPermit(
					Effect.gen(function* () {
						const [had, has] = yield* Effect.all([read(source), read(target)], {
							concurrency: 2,
						})
						const plan = planSync(had, has, baselines.get(key), mode)
						const written = yield* everyOf(plan.write, (cookie) =>
							target.session.setCookie(cookie),
						)
						const removed = yield* everyOf(plan.remove, (cookie) =>
							target.session.removeCookie(cookie),
						)
						yield* Effect.annotateCurrentSpan({
							written: plan.write.length - written.failed,
							removed: plan.remove.length - removed.failed,
						})
						if (written.failed === 0 && removed.failed === 0) {
							baselines.set(key, plan.baseline)
							return
						}
						// What holds now, not what was planned, is what the two agree on.
						const now = new Set((yield* read(target)).map(cookieKey))
						baselines.set(key, new Set([...plan.baseline].filter((each) => now.has(each))))
						const failure = written.failed > 0 ? written : removed
						return yield* new MigrationFailed({
							from,
							to: into,
							operation: written.failed > 0 ? "Write" : "Delete",
							failed: failure.failed,
							cause: failure.cause,
						})
					}),
				)
			}).pipe(Effect.withSpan("CookieSync.sync", { attributes: { from, to: into, mode } })),
	}
}
