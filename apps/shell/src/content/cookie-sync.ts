/**
 * Keeps all engines' jars copies of Bark's cookie store (`cookie-store.ts`) for one profile. A sync reads
 * the jars, takes each one's changes into the store (`capture`), and then gives each jar what the store
 * has that it lacks, replacing its other values and removing what the store deleted (`plan`). Syncs of a
 * profile run one at a time.
 *
 * What an engine took is read back before Bark counts it as in the engine: one it refused (a cookie it
 * judges invalid) is not taken for a sign-out the next time its jar is read, and is not offered again
 * until the store has another value of it.
 */
import type { CookieDetails, EngineName, SessionFailed } from "@bark/engine"
import { Effect, Semaphore } from "effect"
import { cookieKey, sendsTo } from "./cookies.ts"
import {
	capture,
	type CookieRecord,
	isLive,
	keeps,
	normalizeForEngine,
	plan,
	type ProfileCookies,
	removal,
	shareable,
} from "./cookie-store.ts"

/** An engine's cookies, as a sync reads and writes them. */
export interface Jar {
	/** Every cookie in the jar. */
	readonly read: Effect.Effect<ReadonlyArray<CookieDetails>, SessionFailed>
	/** Sets each cookie, replacing one of the same key; one the engine refuses does not stop the rest. */
	readonly write: (cookies: ReadonlyArray<CookieDetails>) => Effect.Effect<void>
}

/** What a sync covers. */
export interface SyncScope {
	/** Only the cookies this address's host gets are given to the engines; every cookie without one. */
	readonly url?: string
	/** The engine whose changes win over the other's when both changed a cookie since the last sync. */
	readonly last?: EngineName
}

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname : undefined)

/**
 * The sync of one profile's store with its replicas. `clock` is the time in seconds since 1970.
 */
export const makeCookieSync = Effect.fnUntraced(function* (
	store: ProfileCookies,
	jars: Readonly<Record<EngineName, Jar>>,
	clock: () => number = () => Date.now() / 1000,
) {
	const lock = yield* Semaphore.make(1)
	// Cursors are local to a live jar. Reopening must replay session cookies even
	// when the previous process acknowledged them. Durable fingerprints distinguish
	// changes made while offline from values the engine simply kept.
	const replicas = Object.entries(jars).map(([name, jar]) => ({
		name,
		jar,
		revision: 0,
		refused: new Map<string, string>(),
	}))
	const readAll = Effect.forEach(
		replicas,
		(replica) =>
			replica.jar.read.pipe(
				Effect.option,
				Effect.map((read) => ({ replica, read })),
			),
		{ concurrency: "unbounded" },
	)

	/** Verify only keys we sent. Unrelated writes racing the readback are
	 * changes from the site and must remain visible to the next capture. */
	const deliver = Effect.fnUntraced(function* (
		replica: (typeof replicas)[number],
		before: ReadonlyArray<CookieDetails>,
		seen: Map<string, string>,
		now: number,
		host: string | undefined,
	) {
		const { name, jar, refused } = replica
		const normalize = (cookie: CookieDetails) => normalizeForEngine(name, cookie)
		const batch = store.changesSince(replica.revision)
		if (!batch.records.size) return { sent: false, revision: batch.revision }
		const given = plan(batch.records, before, now, store.fingerprint, host, refused, normalize)
		const pending = [...given.set, ...given.remove.map(removal)]
		if (pending.length) {
			yield* jar.write(pending)
			const after = yield* jar.read.pipe(Effect.option)
			if (after._tag === "None") return { sent: true }
			const has = new Map(
				after.value
					.filter((cookie) => keeps(cookie, now))
					.map((cookie) => [cookieKey(cookie), store.fingerprint(cookie)]),
			)
			let retry = false
			for (const cookie of given.set) {
				const key = cookieKey(cookie)
				const print = store.fingerprint(normalize(cookie))
				if (has.get(key) === print) seen.set(key, print)
				else if (!has.has(key)) {
					refused.set(key, print)
					yield* Effect.logDebug("An engine refused a cookie", name, cookie.name)
				} else retry = true
			}
			for (const cookie of given.remove) {
				const key = cookieKey(cookie)
				if (has.has(key)) retry = true
				else seen.delete(key)
			}
			if (retry) return { sent: true }
		}

		// A site-only pass can skip earlier events for a different host.
		return { sent: pending.length > 0, revision: host === undefined ? batch.revision : undefined }
	})

	const sync = (scope: SyncScope = {}) =>
		lock.withPermits(1)(
			Effect.gen(function* () {
				const now = clock()
				const reads = yield* readAll
				const seeding = !store.seeded()
				// Never acknowledge a partial initial snapshot. Otherwise a late
				// replica can overwrite the preferred import on the next attempt.
				if (seeding && reads.some(({ read }) => read._tag === "None")) return
				const preferred = seeding ? replicas[0]?.name : scope.last
				const records = new Map(store.records())
				const writes = new Map<string, CookieRecord>()
				const observed = reads
					.toSorted(
						(a, b) => Number(a.replica.name === preferred) - Number(b.replica.name === preferred),
					)
					.flatMap(({ replica, read }) => {
						if (read._tag === "None") return []
						const { recordRevision, seenRevision } = store
						const taken = capture(
							records,
							store.seen(replica.name),
							read.value,
							now,
							store.fingerprint,
							{
								...(store.matchesSeen && { matchesSeen: store.matchesSeen }),
								normalize: (cookie) => normalizeForEngine(replica.name, cookie),
								baseline: store.records(),
								...(recordRevision &&
									seenRevision && {
										superseded: (key: string) =>
											recordRevision(key) > seenRevision(replica.name, key),
									}),
							},
						)
						for (const [key, record] of taken.writes) {
							records.set(key, record)
							writes.set(key, record)
						}
						return [{ replica, before: read.value, seen: taken.seen }]
					})
				// Commit the source events before any side effects on the replicas.
				const snapshots = Object.fromEntries(
					observed.map(({ replica, seen }) => [replica.name, seen]),
				)
				yield* store.commit(writes, snapshots, seeding)
				const host = scope.url === undefined ? undefined : hostOf(scope.url)
				if (scope.url !== undefined && host === undefined) return
				const results = yield* Effect.forEach(
					observed,
					({ replica, before, seen }) =>
						deliver(replica, before, seen, now, host).pipe(
							Effect.map((result) => ({ replica, ...result })),
						),
					{ concurrency: "unbounded" },
				)
				if (results.some((result) => result.sent)) yield* store.commit(new Map(), snapshots)
				for (const result of results)
					if (result.revision !== undefined) result.replica.revision = result.revision
			}),
		)

	const cookies = Effect.sync(() => {
		const now = clock()
		return [...store.records().values()]
			.filter((record) => isLive(record, now))
			.map((record) => record.cookie)
	})

	/**
	 * Cookies the browser sets itself (an import), in one write: the store has them as the newest values,
	 * and the next sync gives them to all replicas.
	 */
	const put = (
		cookies: ReadonlyArray<CookieDetails>,
		apply: Effect.Effect<void, SessionFailed> = Effect.void,
	) =>
		lock.withPermits(1)(
			Effect.gen(function* () {
				const now = clock()
				const writes = new Map<string, CookieRecord>()
				for (const cookie of cookies) {
					if (!shareable(cookie)) continue
					const key = cookieKey(cookie)
					const record = store.records().get(key)
					const created = record !== undefined && isLive(record, now) ? record.created : now
					writes.set(key, { cookie, created, modified: now, deleted: !keeps(cookie, now) })
				}
				yield* store.commit(writes, {})
				yield* apply
			}),
		)

	/**
	 * Clearing a site's data, or every site's without `host`: its cookies leave the store as deleted, so
	 * unchanged replicas cannot restore them.
	 */
	const forget = (host?: string, clear: Effect.Effect<void, SessionFailed> = Effect.void) =>
		lock.withPermits(1)(
			Effect.gen(function* () {
				const now = clock()
				const writes = new Map<string, CookieRecord>()
				for (const [key, record] of store.records()) {
					if (record.deleted) continue
					const domain = record.cookie.domain?.replace(/^\./, "") ?? hostOf(record.cookie.url) ?? ""
					if (
						host === undefined ||
						sendsTo(host, record.cookie) ||
						domain === host ||
						domain.endsWith(`.${host}`)
					)
						writes.set(key, { ...record, modified: now, deleted: true })
				}
				yield* store.commit(writes, {})
				yield* clear
			}),
		)

	return { sync, put, forget, cookies }
})

export type CookieSync = Effect.Success<ReturnType<typeof makeCookieSync>>
