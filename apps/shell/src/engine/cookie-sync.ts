/**
 * Keeps both engines' jars copies of Bark's cookie store (`cookie-store.ts`) for one profile. A sync reads
 * both jars, takes each one's changes into the store (`capture`), and then gives each jar what the store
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
	plan,
	type ProfileCookies,
	removal,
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
 * The sync of one profile's store with its two jars. `clock` is the time in seconds since 1970.
 */
export const makeCookieSync = Effect.fnUntraced(function* (
	store: ProfileCookies,
	jars: Readonly<Record<EngineName, Jar>>,
	clock: () => number = () => Date.now() / 1000,
) {
	const lock = yield* Semaphore.make(1)
	/** The value of each key each engine refused, by engine, for this run. */
	const refused = { Chromium: new Map<string, string>(), WebKit: new Map<string, string>() }

	/** Reads each jar, or none for one that cannot be read: its engine's changes wait for the next sync. */
	const readAll = Effect.all(
		{
			Chromium: jars.Chromium.read.pipe(Effect.option),
			WebKit: jars.WebKit.read.pipe(Effect.option),
		},
		{ concurrency: "unbounded" },
	)

	const sync = (scope: SyncScope = {}) =>
		lock.withPermits(1)(
			Effect.gen(function* () {
				const now = clock()
				const read = yield* readAll
				const records = new Map(store.records())
				const writes = new Map<string, CookieRecord>()
				const seen: Partial<Record<EngineName, Map<string, string>>> = {}
				const seeding = !store.seeded()
				// Seeding takes Chromium's last, which holds what was imported: on a cookie both jars have,
				// it is the sign-in to keep. After that, the engine a page is about to load in.
				const order: ReadonlyArray<EngineName> =
					seeding || scope.last === "Chromium" ? ["WebKit", "Chromium"] : ["Chromium", "WebKit"]
				for (const engine of order) {
					const jar = read[engine]
					if (jar._tag === "None") continue
					const taken = capture(records, store.seen(engine), jar.value, now, store.fingerprint)
					for (const [key, record] of taken.writes) {
						records.set(key, record)
						writes.set(key, record)
					}
					seen[engine] = taken.seen
				}
				// A jar that could not be read is not seeded from: the store waits to be seeded until both are.
				if (seeding && (read.Chromium._tag === "None" || read.WebKit._tag === "None")) {
					yield* store.commit(writes, seen)
					return
				}
				const host = scope.url === undefined ? undefined : hostOf(scope.url)
				if (scope.url !== undefined && host === undefined) {
					yield* store.commit(writes, seen, true)
					return
				}
				yield* Effect.forEach(
					["Chromium", "WebKit"] as const,
					(engine) =>
						Effect.gen(function* () {
							const jar = read[engine]
							const seenThere = seen[engine]
							if (jar._tag === "None" || seenThere === undefined) return
							const given = plan(
								records,
								jar.value,
								now,
								store.fingerprint,
								host,
								refused[engine],
							)
							if (given.set.length === 0 && given.remove.length === 0) return
							yield* jars[engine].write([...given.set, ...given.remove.map(removal)])
							// What the engine has now: what it took counts as seen there, and what it refused does not.
							const after = yield* jars[engine].read.pipe(Effect.option)
							if (after._tag === "None") return
							const has = new Map(
								after.value
									.filter((cookie) => keeps(cookie, now))
									.map((cookie) => [cookieKey(cookie), store.fingerprint(cookie)]),
							)
							for (const cookie of given.set) {
								const key = cookieKey(cookie)
								const print = store.fingerprint(cookie)
								if (has.get(key) === print) seenThere.set(key, print)
								else if (!has.has(key)) {
									refused[engine].set(key, print)
									yield* Effect.logDebug("An engine refused a cookie", engine, cookie.name)
								}
							}
							for (const cookie of given.remove)
								if (!has.has(cookieKey(cookie))) seenThere.delete(cookieKey(cookie))
						}),
					{ concurrency: "unbounded", discard: true },
				)
				yield* store.commit(writes, seen, true)
			}),
		)

	/**
	 * Cookies the browser sets itself (an import), in one write: the store has them as the newest values,
	 * and the next sync gives them to both engines.
	 */
	const put = (cookies: ReadonlyArray<CookieDetails>) =>
		lock.withPermits(1)(
			Effect.gen(function* () {
				const now = clock()
				const writes = new Map<string, CookieRecord>()
				for (const cookie of cookies) {
					if (!keeps(cookie, now)) continue
					const key = cookieKey(cookie)
					const record = store.records().get(key)
					const created = record !== undefined && isLive(record, now) ? record.created : now
					writes.set(key, { cookie, created, modified: now, deleted: false })
				}
				yield* store.commit(writes, {})
			}),
		)

	/**
	 * Clearing a site's data, or every site's without `host`: its cookies leave the store as deleted, so
	 * neither engine's copy brings them back.
	 */
	const forget = (host?: string) =>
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
			}),
		)

	return { sync, put, forget }
})

export type CookieSync = Effect.Success<ReturnType<typeof makeCookieSync>>
