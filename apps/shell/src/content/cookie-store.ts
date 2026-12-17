/**
 * Bark's own cookie store: each profile's cookies as Bark keeps them, which the participating jars are copies
 * of (`cookie-sync.ts`). It is the source of truth, so a sign-in made in one engine reaches the other and a
 * sign-out is not undone by the other engine's copy.
 *
 * A record per cookie key (`cookieKey`: name, host-only or domain, domain, path) holds the cookie, when Bark
 * first had it (`created`) and when it last changed (`modified`). A cookie deleted or expired by a site in
 * either engine stays as a tombstone (`deleted`), so the other engine's copy is removed rather than
 * written back.
 *
 * Engines say nothing of when a cookie changed, so Bark compares each engine's jar with what it last saw
 * of that jar (`seen`, a fingerprint per key) and dates a change by when it reads it:
 *
 * - A cookie whose fingerprint differs from what Bark last saw in that engine is the engine's change, and
 *   is written to the store at the time of the read, replacing the record: the last writer wins.
 * - A cookie Bark saw in the engine and that is no longer there was deleted or expired there. It becomes a
 *   tombstone, unless the store has since taken another value (from the other engine), which is newer.
 * - Two engines changing the same cookie between two reads are read one after the other, and the one read
 *   last wins: the engine a page is about to load in.
 *
 * A record that is a tombstone or has expired is no cookie: copying the store into an engine removes it.
 * Cookies set inside another site's page (partitioned), and ones for no web address, are never kept.
 *
 * Kept on disk in the profile's folder (`cookies.sqlite`), each record's cookie encrypted with AES-256-GCM
 * under a key from the login keychain (`CookieKey`); a private profile's is in memory, gone when it closes.
 */
import type { CookieDetails, EngineName, SessionFailed } from "@bark/engine"
import type { Effect } from "effect"
import { cookieKey, sendsTo } from "./cookies.ts"

/** One cookie as Bark keeps it. Times are in seconds since 1970, as a cookie's `expirationDate` is. */
export interface CookieRecord {
	readonly cookie: CookieDetails
	readonly created: number
	readonly modified: number
	/** A tombstone: the cookie was deleted or expired in an engine at `modified`. */
	readonly deleted: boolean
}

/** What tells one value of a cookie from another: its value and when it expires, to the second. */
export type Fingerprint = (cookie: CookieDetails) => string

/** Whether the cookie expired by `now`. One without an expiry (a session cookie) never does here. */
const expired = (cookie: CookieDetails, now: number) =>
	cookie.expirationDate !== undefined && cookie.expirationDate <= now

/** Only unpartitioned web cookies can enter the profile log. */
export const shareable = (cookie: CookieDetails) =>
	/^https?:\/\//.test(cookie.url) && cookie.partitioned !== true
export const keeps = (cookie: CookieDetails, now: number) => shareable(cookie) && !expired(cookie, now)

/** Whether the record is a cookie an engine should have now. */
export const isLive = (record: CookieRecord, now: number) => !record.deleted && !expired(record.cookie, now)

/**
 * WebKit's `HTTPCookie` has no distinct `SameSite=None` vs unset policy: it reports unset secure cookies
 * as `no_restriction` and explicit non-secure `no_restriction` cookies as `unspecified` (`Pages.swift`).
 * Compare and acknowledge against that expected readback so WebKit normalization never overwrites
 * Chromium's authoritative policy.
 */
export const normalizeForEngine = (engine: EngineName, cookie: CookieDetails): CookieDetails => {
	if (engine !== "WebKit") return cookie
	if (cookie.secure && cookie.sameSite === "unspecified") return { ...cookie, sameSite: "no_restriction" }
	if (!cookie.secure && cookie.sameSite === "no_restriction") return { ...cookie, sameSite: "unspecified" }
	return cookie
}

export interface CaptureOptions {
	readonly matchesSeen?: (cookie: CookieDetails, seenPrint: string) => boolean
	readonly normalize?: (cookie: CookieDetails) => CookieDetails
	/** Records persisted before this sync pass began, used to tell offline attribute changes from sibling writes. */
	readonly baseline?: ReadonlyMap<string, CookieRecord>
	/** Whether another engine already updated `key` after this engine last observed its legacy print. */
	readonly superseded?: (key: string) => boolean
}

/**
 * What an engine's jar, as read at `now`, changes in the store, against what Bark last saw of that jar
 * (`seen`): the records to write, and what Bark has now seen of the jar.
 */
export const capture = (
	records: ReadonlyMap<string, CookieRecord>,
	seen: ReadonlyMap<string, string>,
	jar: ReadonlyArray<CookieDetails>,
	now: number,
	fingerprint: Fingerprint,
	options?: CaptureOptions,
) => {
	const writes = new Map<string, CookieRecord>()
	const seenNow = new Map<string, string>()
	const expected = (cookie: CookieDetails) => (options?.normalize ? options.normalize(cookie) : cookie)
	const baseline = options?.baseline ?? records
	for (const cookie of jar) {
		if (!keeps(cookie, now)) continue
		const key = cookieKey(cookie)
		const print = fingerprint(cookie)
		seenNow.set(key, print)
		const seenPrint = seen.get(key)
		// Exact current-version match: unchanged, whatever the store has since.
		if (seenPrint === print) continue
		const record = records.get(key)
		const kept = record !== undefined && isLive(record, now)
		const prior = baseline.get(key)
		const priorKept = prior !== undefined && isLive(prior, now)
		// Legacy (value, expires)-only match: never resurrect tombstones or overwrite a newer store record
		// written by another engine after this replica last observed its legacy print, and recognize when
		// this replica still matches the pre-sync stored cookie even if a sibling updated `records` earlier
		// in this same sync pass.
		if (
			seenPrint !== undefined &&
			options?.matchesSeen?.(cookie, seenPrint) &&
			(!priorKept ||
				options.superseded?.(key) === true ||
				!options.matchesSeen(expected(prior.cookie), seenPrint) ||
				fingerprint(expected(prior.cookie)) === print)
		)
			continue
		// The store's own value (modulo expected adapter normalization), which the engine took or came to itself.
		if (kept && fingerprint(expected(record.cookie)) === print) continue
		writes.set(key, { cookie, created: kept ? record.created : now, modified: now, deleted: false })
	}
	for (const [key, print] of seen) {
		if (seenNow.has(key)) continue
		const record = records.get(key)
		if (record === undefined || record.deleted) continue
		// Gone from the engine: deleted by the site there, or expired. The value it deleted goes from the
		// store too; a newer one the store took from elsewhere since stays. For legacy (value, expires)-only
		// prints, also check `superseded` (and pre-sync baseline) so a returning offline replica cannot
		// tombstone a cookie whose attributes were strengthened by another engine.
		const expectedPrint = fingerprint(expected(record.cookie))
		const exact = expectedPrint === print
		const prior = baseline.get(key)
		const legacyMatch =
			!exact &&
			options?.matchesSeen?.(expected(record.cookie), print) === true &&
			options.superseded?.(key) !== true &&
			(!prior || fingerprint(expected(prior.cookie)) === expectedPrint)
		if (exact || legacyMatch) writes.set(key, { ...record, modified: now, deleted: true })
	}
	return { writes, seen: seenNow }
}

/**
 * What copying the store into an engine whose jar is `jar` comes to, for the cookies `host` gets or, with
 * none, every cookie: the store's cookies the jar lacks or has another value of (`set`), and the jar's
 * cookies the store has a tombstone for or that expired (`remove`). `skip` holds values the engine refused
 * before, which are not offered again.
 */
export const plan = (
	records: ReadonlyMap<string, CookieRecord>,
	jar: ReadonlyArray<CookieDetails>,
	now: number,
	fingerprint: Fingerprint,
	host?: string,
	skip: ReadonlyMap<string, string> = new Map(),
	normalize?: (cookie: CookieDetails) => CookieDetails,
) => {
	const inJar = new Map(
		jar.filter((cookie) => keeps(cookie, now)).map((cookie) => [cookieKey(cookie), cookie]),
	)
	const set: Array<CookieDetails> = []
	const remove: Array<CookieDetails> = []
	for (const [key, record] of records) {
		if (host !== undefined && !sendsTo(host, record.cookie)) continue
		const has = inJar.get(key)
		if (isLive(record, now)) {
			const expected = normalize ? normalize(record.cookie) : record.cookie
			const print = fingerprint(expected)
			if ((has === undefined || fingerprint(has) !== print) && skip.get(key) !== print)
				set.push(record.cookie)
		} else if (has !== undefined) remove.push(has)
	}
	return { set, remove }
}

/**
 * A cookie that deletes `cookie` where it is set: the same key, already expired. Both engines remove the
 * cookie of that key when given one, and keep nothing of it.
 */
export const removal = (cookie: CookieDetails): CookieDetails => ({ ...cookie, value: "", expirationDate: 1 })

/** One profile's store, open (`ProfileStore.open`). */
export interface ProfileCookies {
	/** Every record, tombstones too, by key. */
	readonly records: () => ReadonlyMap<string, CookieRecord>
	/** Latest mutation per key, ordered by commit. A new replica starts at revision zero. */
	readonly changesSince: (revision: number) => {
		revision: number
		records: ReadonlyMap<string, CookieRecord>
	}
	/** What Bark last saw of the engine's jar, by key. */
	readonly seen: (engine: EngineName) => ReadonlyMap<string, string>
	/** Monotonic change revision of `key` in the store. */
	readonly recordRevision?: (key: string) => number
	/** Monotonic change revision at which `engine` last observed `key`. */
	readonly seenRevision?: (engine: EngineName, key: string) => number
	readonly fingerprint: Fingerprint
	/** Matches a current or legacy `seen` fingerprint against `cookie` without resurrecting tombstones. */
	readonly matchesSeen?: (cookie: CookieDetails, seenPrint: string) => boolean
	/** Whether the store has been seeded from the engines' jars, which happens once (`cookie-sync.ts`). */
	readonly seeded: () => boolean
	/**
	 * Writes `writes` and what Bark now has seen of each engine named in `seen` (all of it, replacing what
	 * was), and marks the store seeded with `seeded`: in memory, and on disk in one transaction.
	 */
	readonly commit: (
		writes: ReadonlyMap<string, CookieRecord>,
		seen: Partial<Record<EngineName, ReadonlyMap<string, string>>>,
		seeded?: boolean,
	) => Effect.Effect<void, SessionFailed>
}
