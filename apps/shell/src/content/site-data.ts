import { type EngineName, type EngineSession, type Page, SessionFailed } from "@bark/engine"
import { Effect, Exit, Schema, Semaphore } from "effect"

import { siteKey, type SiteDatabase } from "./site-database.ts"
import { defaultBudget, websiteStorage, webOrigin } from "./website-storage.ts"

const Entries = Schema.Array(Schema.Tuple([Schema.String, Schema.String]))
const decodeOrigin = Schema.decodeUnknownSync(
	Schema.fromJsonString(
		Schema.Struct({
			values: Entries,
			replicas: Schema.Array(Schema.Tuple([Schema.String, Entries])),
		}),
	),
)
const decodePending = Schema.decodeUnknownSync(
	Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.Array(Schema.String)]))),
)
const pendingKey = "pending"
/** A clear remains outstanding until every engine that has opened the profile acknowledges it.
 * Only opaque native data stays with the engine. A cache clear leaves origin data alone. */
export const profileSiteData = (
	db: SiteDatabase,
	sessions: ReadonlyMap<EngineName, EngineSession>,
	changed?: () => void,
	budget = defaultBudget,
) => {
	const lock = Semaphore.makeUnsafe(1)
	const pending = new Map<string, Set<string>>()
	const journal = () => JSON.stringify([...pending].map(([name, items]) => [name, [...items]]))
	const save = () => db.savePending(journal())
	const blocked = (name: EngineName, origin: string) => {
		const queue = pending.get(name)
		return !queue || queue.has("sites") || queue.has("all") || queue.has(origin)
	}
	const storage = websiteStorage(db, sessions, lock, blocked, budget, changed)
	const apply = (s: EngineSession, command: string) =>
		command === "cache"
			? s.clearCache
			: command === "sites"
				? s.clearSiteData
				: command === "all"
					? s.clearData()
					: s.clearData(command)
	const drain = Effect.gen(function* () {
		let failure: Exit.Exit<void, SessionFailed> | undefined
		for (const [name, session] of sessions) {
			const queue = pending.get(name)
			if (!queue) continue
			for (const command of queue) {
				const result = yield* Effect.exit(apply(session, command))
				if (Exit.isFailure(result)) {
					failure ??= result
					continue
				}
				queue.delete(command)
				yield* Effect.try({ try: save, catch: (cause) => new SessionFailed({ cause }) })
			}
		}
		if (failure) return yield* failure
	})
	// Do not re-import a native cookie jar whose site data deletion failed.
	const canReadCookies = (name: EngineName) => {
		const queue = pending.get(name)
		return queue !== undefined && (queue.size === 0 || (queue.size === 1 && queue.has("cache")))
	}
	const restore = Effect.gen(function* () {
		const data = db.read(pendingKey)
		if (data) for (const [name, commands] of decodePending(data)) pending.set(name, new Set(commands))
		for (const name of sessions.keys()) if (!pending.has(name)) pending.set(name, new Set())
		if (data !== journal()) save()
		yield* drain
	}).pipe(Effect.catchCause(() => Effect.logWarning("Could not replay every site data clear")))
	const clear = (command: string) =>
		lock.withPermits(1)(
			Effect.try({
				try: () => {
					const all = command === "all" || command === "sites"

					for (const queue of pending.values()) {
						if (all)
							for (const existing of queue)
								if (existing !== "cache" && existing !== "all") queue.delete(existing)
						if (!queue.has("all") || command === "cache") queue.add(command)
					}
					if (command === "cache") save()
					else {
						storage.invalidate()
						db.clear(journal(), all ? undefined : command)
						changed?.()
					}
				},
				catch: (cause) => new SessionFailed({ cause }),
			}).pipe(Effect.andThen(drain)),
		)

	// Each engine's last acknowledged values distinguish a deletion from a key
	// which has not reached that engine yet. Never treat a failed read as empty.
	const syncLocal = (name: EngineName, page: Page) =>
		lock.withPermits(1)(
			Effect.gen(function* () {
				const adapter = sessions.get(name)?.localStorage
				const origin = webOrigin(page.url())
				if (!adapter || !origin || page.isDestroyed() || blocked(name, origin)) return
				const key = siteKey(origin)
				let raw = db.read(key)
				const saved = raw ? decodeOrigin(raw) : undefined
				const replicas = new Map(saved?.replicas)
				const previous = new Map(replicas.get(name))
				const values = new Map(saved?.values)
				const snapshot = yield* adapter.read(page, origin)
				const actual = new Map(snapshot)
				for (const [k, v] of actual)
					if (previous.get(k) !== v && (replicas.has(name) || !values.has(k))) values.set(k, v)
				for (const [k, v] of previous) if (!actual.has(k) && values.get(k) === v) values.delete(k)
				const persist = () => {
					replicas.set(name, [...actual])
					const next = JSON.stringify({ values: [...values], replicas: [...replicas] })
					if (Buffer.byteLength(next) + 30 > budget.originBytes)
						throw new RangeError("Origin storage budget exhausted")
					const safe =
						[...replicas.values()].every(
							(entries) =>
								entries.length === values.size &&
								entries.every(([k, v]) => values.get(k) === v),
						) &&
						[...sessions].every(
							([engine, session]) => !session.localStorage || replicas.has(engine),
						)
					db.mirror(key, next, safe, budget.profileBytes, next === raw)
					raw = next
				}
				if (!raw && !actual.size) return
				persist()
				const edits = [...new Set([...values.keys(), ...actual.keys()])]
					.filter((k) => actual.get(k) !== values.get(k))
					.map((k) => [k, actual.get(k) ?? null, values.get(k) ?? null] as const)
				if (!edits.length) return
				// Conditional updates avoid overwriting a site's writes since the read.
				const applied = yield* adapter.apply(page, origin, edits)
				for (const [k, , v] of edits)
					if (applied.has(k)) {
						if (v === null) actual.delete(k)
						else actual.set(k, v)
					}
				persist()
			}).pipe(
				Effect.timeout("2 seconds"),
				Effect.catchCause(() => Effect.logDebug("Site storage unavailable")),
			),
		)
	const sync = (name: EngineName, page: Page) => {
		const session = sessions.get(name)
		if (!session?.inspectStorage) return session?.localStorage ? syncLocal(name, page) : Effect.void
		return Effect.all([syncLocal(name, page), storage.inspect(name, page)], {
			concurrency: 2,
			discard: true,
		})
	}
	const clearData = (url?: string) => {
		if (url === undefined) return clear("all")
		const origin = webOrigin(url)
		return origin ? clear(origin) : Effect.fail(new SessionFailed({ cause: "Expected a web origin" }))
	}
	return {
		restore,
		storage,
		canReadCookies,
		clearData,
		clearSiteData: clear("sites"),
		clearCache: clear("cache"),
		sync,
	}
}
