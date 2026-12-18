import { type EngineName, type EngineSession, type Page, SessionFailed } from "@bark/engine"
import { Deferred, Effect, Exit, Option, Schema, Semaphore } from "effect"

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
	// Always initialize queues for current engines up front so corrupt persisted metadata
	// or clears before restore can never skip current engines.
	const pending = new Map<string, Set<string>>([...sessions.keys()].map((name) => [name, new Set()]))
	let allClearGeneration = 0
	const originClearGenerations = new Map<string, number>()
	const clearVersion = (origin: string) =>
		`${allClearGeneration}:${originClearGenerations.get(origin) ?? 0}`
	/** Monotonic revision counter across the instance so evicted origins never reset to 0. */
	let nextRevision = 0
	/** Latest sync revision per `(engine, origin)` so out-of-order reads/acks cannot overwrite newer state. */
	const revisions = new Map<string, number>()
	/** Count of in-flight `adapter.read` calls per `(engine, origin)` so eviction never drops active revisions. */
	const activeReads = new Map<string, number>()
	/** In-flight native `localStorage.apply` writes per origin; `drain` waits for them before native clear. */
	const activeWrites = new Map<
		string,
		Set<{ readonly engine: EngineName; readonly done: Deferred.Deferred<boolean> }>
	>()
	/** `(engine, origin)` keys whose `adapter.apply` timed out/interrupted without native confirmation. */
	const unsettledWrites = new Set<string>()
	/** Serializes `adapter.apply` + post-apply checkpoint ack per `(engine, origin)` without blocking clears. */
	const activeReplicaWrite = new Map<string, Deferred.Deferred<void>>()
	/**
	 * Conditional `{ expected, desired }` transitions handed to pre-startup scripts per `(engine, origin, key)`
	 * so stale prepared writes never revert newer mirror state while genuine site edits from a newer checkpoint
	 * still propagate.
	 */
	const preparedLocal = new Map<
		string,
		Map<string, Array<{ readonly expected: string | null; readonly desired: string | null }>>
	>()
	const localEngines = [...sessions.values()].filter((session) => session.localStorage !== undefined).length
	const journal = () => JSON.stringify([...pending].map(([name, items]) => [name, [...items]]))
	const save = () => db.savePending(journal())
	const blocked = (name: EngineName, origin: string) => {
		const queue = pending.get(name)
		return !queue || queue.has("sites") || queue.has("all") || queue.has(origin)
	}
	const readOriginSafe = (key: string) => {
		try {
			const raw = db.read(key)
			if (!raw) return undefined
			return { raw, saved: decodeOrigin(raw) }
		} catch {
			return undefined
		}
	}
	const recordPreparedLocal = (
		destination: EngineName,
		origin: string,
		edits: ReadonlyArray<readonly [string, string | null, string | null]>,
	) => {
		const replicaKey = `${destination}/${origin}`
		let keys = preparedLocal.get(replicaKey)
		if (!keys) {
			keys = new Map()
			preparedLocal.set(replicaKey, keys)
		}
		for (const [k, expected, desired] of edits) {
			let list = keys.get(k)
			if (!list) {
				list = []
				keys.set(k, list)
			}
			if (!list.some((item) => item.expected === expected && item.desired === desired))
				list.push({ expected, desired })
		}
	}
	const prunePreparedLocal = (
		replicaKey: string,
		destination: EngineName,
		origin: string,
		checkpoint: ReadonlyMap<string, string>,
		skipped?: ReadonlySet<string>,
	) => {
		const keys = preparedLocal.get(replicaKey)
		if (!keys) return
		if (!storage.hasPrepared(destination, origin)) {
			if (!skipped?.size) {
				preparedLocal.delete(replicaKey)
				return
			}
			for (const k of [...keys.keys()]) if (!skipped.has(k)) keys.delete(k)
			if (keys.size === 0) preparedLocal.delete(replicaKey)
			return
		}
		for (const [k, list] of keys) {
			if (skipped?.has(k)) continue
			const current = checkpoint.get(k) ?? null
			const kept = list.filter((item) => item.expected === current)
			if (kept.length) keys.set(k, kept)
			else keys.delete(k)
		}
		if (keys.size === 0) preparedLocal.delete(replicaKey)
	}
	const clearReplicaState = (origin?: string) => {
		if (origin === undefined) {
			revisions.clear()
			preparedLocal.clear()
			return
		}
		const suffix = `/${origin}`
		for (const key of revisions.keys()) if (key.endsWith(suffix)) revisions.delete(key)
		for (const key of preparedLocal.keys()) if (key.endsWith(suffix)) preparedLocal.delete(key)
	}
	const pruneEvicted = () => {
		for (const replicaKey of revisions.keys()) {
			if (activeReplicaWrite.has(replicaKey) || (activeReads.get(replicaKey) ?? 0) > 0) continue
			const slash = replicaKey.indexOf("/")
			if (slash < 0) continue
			const origin = replicaKey.slice(slash + 1)
			if (readOriginSafe(siteKey(origin)) === undefined) {
				revisions.delete(replicaKey)
				preparedLocal.delete(replicaKey)
			}
		}
	}
	const collectActiveWrites = (engine: EngineName, origin?: string) => {
		const found: Array<{ readonly engine: EngineName; readonly done: Deferred.Deferred<boolean> }> = []
		if (origin === undefined) {
			for (const set of activeWrites.values())
				for (const entry of set) if (entry.engine === engine) found.push(entry)
		} else {
			const set = activeWrites.get(origin)
			if (set) for (const entry of set) if (entry.engine === engine) found.push(entry)
		}
		return found
	}
	const hasUnsettledWrite = (engine: EngineName, origin?: string) => {
		if (origin !== undefined) return unsettledWrites.has(`${engine}/${origin}`)
		const prefix = `${engine}/`
		for (const key of unsettledWrites) if (key.startsWith(prefix)) return true
		return false
	}
	const storage = websiteStorage(db, sessions, lock, blocked, budget, changed, {
		onLocalPrepared: recordPreparedLocal,
		onEvict: pruneEvicted,
	})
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
			for (const command of [...queue]) {
				if (command !== "cache") {
					const all = command === "all" || command === "sites"
					const origin = all ? undefined : command
					// Enforce write barriers and prepared-script cancellation for EVERY queued storage
					// clear on every path into drain (including unrelated clearCache calls).
					const inFlight = collectActiveWrites(name, origin)
					let unsettled = hasUnsettledWrite(name, origin)
					if (inFlight.length) {
						const waited = yield* Effect.forEach(
							inFlight,
							(entry) =>
								Deferred.await(entry.done).pipe(
									Effect.timeoutOption("2 seconds"),
									Effect.map((settled) => Option.isSome(settled) && settled.value),
								),
							{ concurrency: "unbounded" },
						)
						if (waited.some((settled) => !settled)) unsettled = true
					}
					if (!unsettled && hasUnsettledWrite(name, origin)) unsettled = true
					const cancelFailed = yield* storage.cancelPrepared(origin, name)
					if (unsettled || cancelFailed.has(name)) {
						failure ??= Exit.fail(
							new SessionFailed({ cause: "Pending storage operation prevented clear" }),
						)
						continue
					}
				}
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
		const data = yield* Effect.try(() => {
			const raw = db.read(pendingKey)
			if (raw) for (const [name, commands] of decodePending(raw)) pending.set(name, new Set(commands))
			return raw
		}).pipe(
			Effect.catch(() =>
				Effect.logWarning("Could not read pending site data clears; keeping current engines").pipe(
					Effect.as(undefined),
				),
			),
		)
		for (const name of sessions.keys()) if (!pending.has(name)) pending.set(name, new Set())
		if (data !== journal()) save()
		yield* drain
	}).pipe(Effect.catchCause(() => Effect.logWarning("Could not replay every site data clear")))
	const clear = (command: string) =>
		lock.withPermits(1)(
			Effect.gen(function* () {
				const all = command === "all" || command === "sites"
				yield* Effect.try({
					try: () => {
						for (const name of sessions.keys())
							if (!pending.has(name)) pending.set(name, new Set())
						for (const queue of pending.values()) {
							if (all)
								for (const existing of queue)
									if (existing !== "cache" && existing !== "all") queue.delete(existing)
							if (!queue.has("all") || command === "cache") queue.add(command)
						}
						if (command === "cache") save()
						else {
							if (all) {
								allClearGeneration++
								originClearGenerations.clear()
							} else {
								originClearGenerations.set(
									command,
									(originClearGenerations.get(command) ?? 0) + 1,
								)
							}
							storage.invalidate()
							clearReplicaState(all ? undefined : command)
							db.clear(journal(), all ? undefined : command)
							changed?.()
						}
					},
					catch: (cause) => new SessionFailed({ cause }),
				})
				yield* drain
			}),
		)

	/**
	 * Conditional localStorage edits `[key, expected, desired]` `destination` has not yet acknowledged for
	 * `url`'s origin, for pre-startup injection. Corrupt mirror rows safely yield no edits.
	 */
	const pendingLocal = (
		destination: EngineName,
		url: string,
	): ReadonlyArray<readonly [string, string | null, string | null]> => {
		const origin = webOrigin(url)
		if (!origin || blocked(destination, origin)) return []
		const found = readOriginSafe(siteKey(origin))
		if (!found) return []
		const values = new Map(found.saved.values)
		const replicas = new Map(found.saved.replicas)
		const known = replicas.has(destination) ? new Map(replicas.get(destination)) : undefined
		const edits: Array<readonly [string, string | null, string | null]> = []
		for (const [k, v] of values) {
			const expected = known?.get(k) ?? null
			if (expected !== v) edits.push([k, expected, v])
		}
		if (known) for (const [k, v] of known) if (!values.has(k)) edits.push([k, v, null])
		return edits
	}

	/** Best-effort Effect that prepares pending localStorage for `page` before startup, never blocking navigation. */
	const prepareLocal = (destination: EngineName, page: Page, url: string): Effect.Effect<void> =>
		Effect.suspend(() => {
			const started = storage.currentGeneration()
			const edits = pendingLocal(destination, url)
			if (!edits.length) return Effect.void
			const send = storage.transfer(destination, url, [], edits, started)
			return send ? send(page) : Effect.void
		}).pipe(Effect.catchCause(() => Effect.logDebug("Could not prepare local storage")))

	const persistOrigin = (
		key: string,
		raw: string | undefined,
		values: Map<string, string>,
		replicas: Map<string, ReadonlyArray<readonly [string, string]>>,
	) => {
		const next = JSON.stringify({ values: [...values], replicas: [...replicas] })
		if (Buffer.byteLength(next) + 30 > budget.originBytes)
			throw new RangeError("Origin storage budget exhausted")
		const safe =
			[...replicas.values()].every(
				(entries) => entries.length === values.size && entries.every(([k, v]) => values.get(k) === v),
			) && [...sessions].every(([engine, session]) => !session.localStorage || replicas.has(engine))
		if (db.mirror(key, next, safe, budget.profileBytes, next === raw)) pruneEvicted()
	}

	// Each engine's last acknowledged values distinguish a deletion from a key
	// which has not reached that engine yet. Never treat a failed read as empty.
	// Never hold the profile DB lock across async isolated-world reads; track per-(engine, origin)
	// revisions to reject stale snapshots, serialize applies per replica, and barrier native writes
	// against concurrent clears.
	const syncLocal = (name: EngineName, page: Page) =>
		Effect.gen(function* () {
			const adapter = sessions.get(name)?.localStorage
			const origin = webOrigin(page.url())
			if (!adapter || !origin || page.isDestroyed() || blocked(name, origin)) return
			const key = siteKey(origin)
			// Single-engine profiles with no pre-existing mirrored row need no localStorage mirroring.
			if (localEngines < 2 && readOriginSafe(key) === undefined) return
			const replicaKey = `${name}/${origin}`
			// Serialize against any in-flight apply+ack for this same (engine, origin) before bumping
			// its revision or reading storage, so overlapping applies never race or discard checkpoints.
			while (true) {
				const active = activeReplicaWrite.get(replicaKey)
				if (!active) break
				const waited = yield* Deferred.await(active).pipe(Effect.timeoutOption("2 seconds"))
				if (Option.isNone(waited)) return
			}
			if (page.isDestroyed() || webOrigin(page.url()) !== origin || blocked(name, origin)) return
			const started = clearVersion(origin)
			const revision = ++nextRevision
			revisions.set(replicaKey, revision)
			activeReads.set(replicaKey, (activeReads.get(replicaKey) ?? 0) + 1)
			const snapshot = yield* adapter.read(page, origin).pipe(
				Effect.timeout("2 seconds"),
				Effect.ensuring(
					Effect.sync(() => {
						const remaining = (activeReads.get(replicaKey) ?? 1) - 1
						if (remaining <= 0) activeReads.delete(replicaKey)
						else activeReads.set(replicaKey, remaining)
					}),
				),
			)
			const actual = new Map(snapshot)
			const plan = yield* lock.withPermits(1)(
				Effect.sync(() => {
					if (
						started !== clearVersion(origin) ||
						revisions.get(replicaKey) !== revision ||
						activeReplicaWrite.has(replicaKey) ||
						page.isDestroyed() ||
						webOrigin(page.url()) !== origin ||
						blocked(name, origin)
					)
						return undefined
					const found = readOriginSafe(key)
					const raw = found?.raw
					const saved = found?.saved
					const replicas = new Map(saved?.replicas)
					const previous = new Map(replicas.get(name))
					const values = new Map(saved?.values)
					const prepared = preparedLocal.get(replicaKey)
					const isPreparedTransition = (k: string, observed: string | null) => {
						const list = prepared?.get(k)
						if (!list) return false
						const checkpoint = previous.get(k) ?? null
						return list.some((item) => item.expected === checkpoint && item.desired === observed)
					}
					for (const [k, v] of actual)
						if (
							previous.get(k) !== v &&
							!isPreparedTransition(k, v) &&
							(replicas.has(name) || !values.has(k))
						)
							values.set(k, v)
					for (const [k, v] of previous)
						if (!actual.has(k) && values.get(k) === v && !isPreparedTransition(k, null))
							values.delete(k)
					if (!raw && !actual.size) {
						prunePreparedLocal(replicaKey, name, origin, actual)
						return undefined
					}
					replicas.set(name, [...actual])
					persistOrigin(key, raw, values, replicas)
					const edits = [...new Set([...values.keys(), ...actual.keys()])]
						.filter((k) => actual.get(k) !== values.get(k))
						.map((k) => [k, actual.get(k) ?? null, values.get(k) ?? null] as const)
					if (!edits.length) {
						prunePreparedLocal(replicaKey, name, origin, actual)
						return undefined
					}
					// Register in-flight native write + per-replica apply barrier atomically under `lock`
					// so concurrent clears wait for native mutations and concurrent syncs wait for ack.
					const writeEntry = { engine: name, done: Deferred.makeUnsafe<boolean>() }
					const set = activeWrites.get(origin) ?? new Set()
					set.add(writeEntry)
					activeWrites.set(origin, set)
					const syncDone = Deferred.makeUnsafe<void>()
					activeReplicaWrite.set(replicaKey, syncDone)
					return { edits, writeEntry, syncDone }
				}),
			)
			if (!plan) return
			const { edits, writeEntry, syncDone } = plan
			yield* Effect.gen(function* () {
				// Conditional updates avoid overwriting a site's writes since the read.
				// Mark `settled = true` BEFORE `Effect.timeout` so a timeout or interruption leaves
				// `settled = false` and records `unsettledWrites`, preventing clears from succeeding
				// while a late native write could still land.
				let settled = false
				const applied = yield* adapter.apply(page, origin, edits).pipe(
					Effect.tap(() =>
						Effect.sync(() => {
							settled = true
						}),
					),
					Effect.tapError(() =>
						Effect.sync(() => {
							settled = true
						}),
					),
					Effect.timeout("10 seconds"),
					Effect.ensuring(
						Effect.sync(() => {
							const set = activeWrites.get(origin)
							set?.delete(writeEntry)
							if (set?.size === 0) activeWrites.delete(origin)
							if (!settled) unsettledWrites.add(replicaKey)
							Deferred.doneUnsafe(writeEntry.done, Effect.succeed(settled))
						}),
					),
				)
				const skipped = new Set<string>()
				for (const [k, , v] of edits)
					if (applied.has(k)) {
						if (v === null) actual.delete(k)
						else actual.set(k, v)
					} else {
						skipped.add(k)
					}
				yield* lock.withPermits(1)(
					Effect.sync(() => {
						if (
							started !== clearVersion(origin) ||
							revisions.get(replicaKey) !== revision ||
							blocked(name, origin)
						)
							return
						const found = readOriginSafe(key)
						if (!found) return
						const replicas = new Map(found.saved.replicas)
						const values = new Map(found.saved.values)
						replicas.set(name, [...actual])
						persistOrigin(key, found.raw, values, replicas)
						prunePreparedLocal(replicaKey, name, origin, actual, skipped)
					}),
				)
			}).pipe(
				Effect.ensuring(
					Effect.sync(() => {
						if (activeReplicaWrite.get(replicaKey) === syncDone)
							activeReplicaWrite.delete(replicaKey)
						Deferred.doneUnsafe(syncDone, Effect.void)
					}),
				),
			)
		}).pipe(Effect.catchCause(() => Effect.logDebug("Site storage unavailable")))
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
		pendingLocal,
		prepareLocal,
		hasMultipleEngines: () => pending.size > 1,
		canReadCookies,
		clearData,
		clearSiteData: clear("sites"),
		clearCache: clear("cache"),
		sync,
	}
}
