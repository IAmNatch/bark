/**
 * Bark's own cookie store: each profile's cookies as Bark keeps them, which both engines' jars are copies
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
import type { CookieDetails, EngineName } from "@bark/engine"
import { Context, Data, Effect, Layer, Schema, type Scope } from "effect"
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto"
import { existsSync, mkdirSync, renameSync } from "node:fs"
import { dirname } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Cookie, cookieKey, sendsTo } from "./cookies.ts"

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

/** Whether Bark keeps the cookie at all: a web address's, not partitioned, and not expired. */
export const keeps = (cookie: CookieDetails, now: number) =>
	/^https?:\/\//.test(cookie.url) && cookie.partitioned !== true && !expired(cookie, now)

/** Whether the record is a cookie an engine should have now. */
export const isLive = (record: CookieRecord, now: number) => !record.deleted && !expired(record.cookie, now)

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
) => {
	const writes = new Map<string, CookieRecord>()
	const seenNow = new Map<string, string>()
	for (const cookie of jar) {
		if (!keeps(cookie, now)) continue
		const key = cookieKey(cookie)
		const print = fingerprint(cookie)
		seenNow.set(key, print)
		// As Bark last saw it here: the engine did not change it, whatever the store has since.
		if (seen.get(key) === print) continue
		const record = records.get(key)
		const kept = record !== undefined && isLive(record, now)
		// The store's own value, which the engine took from it or came to by itself.
		if (kept && fingerprint(record.cookie) === print) continue
		writes.set(key, { cookie, created: kept ? record.created : now, modified: now, deleted: false })
	}
	for (const [key, print] of seen) {
		if (seenNow.has(key)) continue
		const record = records.get(key)
		// Gone from the engine: deleted by the site there, or expired. The value it deleted goes from the
		// store too; a newer one the store took from elsewhere since stays.
		if (record !== undefined && !record.deleted && fingerprint(record.cookie) === print)
			writes.set(key, { ...record, modified: now, deleted: true })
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
			const print = fingerprint(record.cookie)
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

/** The key the store's records are encrypted with could not be had. */
export class CookieKeyFailed extends Data.TaggedError("CookieKeyFailed")<{ readonly cause: unknown }> {}

/**
 * The key a profile's cookie store on disk is encrypted with: 32 random bytes, the same for every profile
 * of the browser, and kept outside the profile's folder (the login keychain, `cookie-key.ts`).
 */
export class CookieKey extends Context.Service<
	CookieKey,
	{ readonly key: Effect.Effect<Uint8Array, CookieKeyFailed> }
>()("bark/CookieKey") {
	/** A key of the caller's: a test's, or a smoke run's, which never asks the keychain. */
	static readonly fixed = (key: Uint8Array) => Layer.succeed(CookieKey, { key: Effect.succeed(key) })
}

/** One profile's store, open (`CookieStore.open`). */
export interface ProfileCookies {
	/** Every record, tombstones too, by key. */
	readonly records: () => ReadonlyMap<string, CookieRecord>
	/** What Bark last saw of the engine's jar, by key. */
	readonly seen: (engine: EngineName) => ReadonlyMap<string, string>
	readonly fingerprint: Fingerprint
	/** Whether the store has been seeded from the engines' jars, which happens once (`cookie-sync.ts`). */
	readonly seeded: () => boolean
	/** Closes its file. */
	readonly close: () => void
	/**
	 * Writes `writes` and what Bark now has seen of each engine named in `seen` (all of it, replacing what
	 * was), and marks the store seeded with `seeded`: in memory, and on disk in one transaction.
	 */
	readonly commit: (
		writes: ReadonlyMap<string, CookieRecord>,
		seen: Partial<Record<EngineName, ReadonlyMap<string, string>>>,
		seeded?: boolean,
	) => Effect.Effect<void>
}

/** How long a tombstone is kept: long enough for every engine's copy to have gone. */
const TOMBSTONE_DAYS = 30
const ENGINES: ReadonlyArray<EngineName> = ["Chromium", "WebKit"]

/** The two keys a store uses, from its key: one to encrypt cookies, one to fingerprint them. */
const keysOf = (key: Uint8Array) => ({
	cipher: Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "bark cookie store: cookies", 32)),
	print: Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "bark cookie store: fingerprints", 32)),
})

/** `v1`, the nonce, the tag, then the encrypted text. */
const encrypt = (cipherKey: Buffer, text: string) => {
	const nonce = randomBytes(12)
	const cipher = createCipheriv("aes-256-gcm", cipherKey, nonce)
	const sealed = Buffer.concat([cipher.update(text, "utf8"), cipher.final()])
	return Buffer.concat([Buffer.from("v1"), nonce, cipher.getAuthTag(), sealed])
}

/** The text `encrypt` sealed, or a failure for one sealed with another key or changed since. */
const decrypt = (cipherKey: Buffer, sealed: Uint8Array) => {
	const bytes = Buffer.from(sealed)
	if (bytes.subarray(0, 2).toString() !== "v1") throw new Error("Not a v1 cookie")
	const decipher = createDecipheriv("aes-256-gcm", cipherKey, bytes.subarray(2, 14))
	decipher.setAuthTag(bytes.subarray(14, 30))
	return Buffer.concat([decipher.update(bytes.subarray(30)), decipher.final()]).toString("utf8")
}

/** A cookie as the store kept it, read back as an engine's reply is. */
const cookieOf = Schema.decodeUnknownSync(Schema.fromJsonString(Cookie))

/** The text the store's check row holds, encrypted, to tell the right key from another. */
const CHECK = "bark cookie store"

/** A row of `cookies`, as SQLite gives it. */
interface CookieRow {
	readonly key: string
	readonly sealed: Uint8Array
	readonly created: number
	readonly modified: number
	readonly deleted: number
}

/** A row of `seen`. */
interface SeenRow {
	readonly engine: string
	readonly key: string
	readonly print: string
}

/**
 * Opens a store at `file` (made if it is not there), or in memory without one, with `key`. A file that
 * the key does not open (the keychain's item was made again) is set aside as `<file>.unreadable` and a new
 * store begins, which is seeded from the engines again.
 */
export const openStore = (file: string | undefined, key: Uint8Array, now: number): ProfileCookies => {
	const keys = keysOf(key)
	const fingerprint: Fingerprint = (cookie) =>
		createHmac("sha256", keys.print)
			.update(
				`${cookie.value}\0${cookie.expirationDate === undefined ? "" : Math.floor(cookie.expirationDate)}`,
			)
			.digest("base64url")
			.slice(0, 22)
	const open = () => {
		if (file !== undefined) mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
		const database = new DatabaseSync(file ?? ":memory:")
		// A sync writes often: the log lets a commit go without waiting for the disk, and a crash loses at
		// most the last few, which the engines' jars still have.
		database.exec(`
			PRAGMA journal_mode = WAL;
			PRAGMA synchronous = NORMAL;
			CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value BLOB NOT NULL);
			CREATE TABLE IF NOT EXISTS cookies (
				key TEXT PRIMARY KEY, sealed BLOB NOT NULL, created REAL NOT NULL, modified REAL NOT NULL,
				deleted INTEGER NOT NULL
			);
			CREATE TABLE IF NOT EXISTS seen (
				engine TEXT NOT NULL, key TEXT NOT NULL, print TEXT NOT NULL, PRIMARY KEY (engine, key)
			);
		`)
		return database
	}
	let database = open()
	const check = database.prepare("SELECT value FROM meta WHERE name = 'check'").get()
	const sealedCheck = check?.["value"]
	if (sealedCheck instanceof Uint8Array) {
		let opens = false
		try {
			opens = decrypt(keys.cipher, sealedCheck) === CHECK
		} catch {
			opens = false
		}
		if (!opens && file !== undefined) {
			database.close()
			// Its log goes with it, or the new store would take it for its own.
			for (const suffix of ["", "-wal", "-shm"])
				if (existsSync(`${file}${suffix}`))
					renameSync(`${file}${suffix}`, `${file}.unreadable${suffix}`)
			database = open()
		}
	}
	database
		.prepare("INSERT OR IGNORE INTO meta (name, value) VALUES ('check', ?)")
		.run(encrypt(keys.cipher, CHECK))
	// Tombstones old enough, and cookies long expired, have nothing left to say.
	database
		.prepare("DELETE FROM cookies WHERE deleted = 1 AND modified < ?")
		.run(now - TOMBSTONE_DAYS * 86_400)

	const records = new Map<string, CookieRecord>()
	for (const row of database.prepare("SELECT key, sealed, created, modified, deleted FROM cookies").all()) {
		// SAFETY: the columns are the table's, as made above.
		const { key: rowKey, sealed, created, modified, deleted } = row as unknown as CookieRow
		try {
			const cookie = cookieOf(decrypt(keys.cipher, sealed))
			records.set(rowKey, { cookie, created, modified, deleted: deleted === 1 })
		} catch {
			// One that does not open is as if it were not there: the engines' copies bring it back.
		}
	}
	const seen = new Map<EngineName, Map<string, string>>(ENGINES.map((engine) => [engine, new Map()]))
	for (const row of database.prepare("SELECT engine, key, print FROM seen").all()) {
		// SAFETY: the columns are the table's, as made above.
		const each = row as unknown as SeenRow
		const record = records.get(each.key)
		// A session cookie is gone from an engine once it quits, which is no sign-out: it is not counted
		// as seen there, so the store gives it back rather than removing it.
		if (record !== undefined && record.cookie.expirationDate === undefined) continue
		seen.get(each.engine === "WebKit" ? "WebKit" : "Chromium")?.set(each.key, each.print)
	}
	let seeded = database.prepare("SELECT value FROM meta WHERE name = 'seeded'").get() !== undefined

	const upsert = database.prepare(
		"INSERT OR REPLACE INTO cookies (key, sealed, created, modified, deleted) VALUES (?, ?, ?, ?, ?)",
	)
	const forgetSeen = database.prepare("DELETE FROM seen WHERE engine = ? AND key = ?")
	const addSeen = database.prepare("INSERT OR REPLACE INTO seen (engine, key, print) VALUES (?, ?, ?)")
	const markSeeded = database.prepare("INSERT OR REPLACE INTO meta (name, value) VALUES ('seeded', '1')")

	return {
		records: () => records,
		seen: (engine) => seen.get(engine) ?? new Map(),
		fingerprint,
		seeded: () => seeded,
		close: () => database.close(),
		commit: (writes, seenNow, seededNow) =>
			Effect.sync(() => {
				database.exec("BEGIN")
				try {
					for (const [rowKey, record] of writes) {
						records.set(rowKey, record)
						upsert.run(
							rowKey,
							encrypt(keys.cipher, JSON.stringify(record.cookie)),
							record.created,
							record.modified,
							record.deleted ? 1 : 0,
						)
					}
					for (const engine of ENGINES) {
						const now = seenNow[engine]
						if (now === undefined) continue
						// Only what changed is written: most of a jar is as it was.
						const before = seen.get(engine) ?? new Map<string, string>()
						for (const rowKey of before.keys())
							if (!now.has(rowKey)) forgetSeen.run(engine, rowKey)
						for (const [rowKey, print] of now)
							if (before.get(rowKey) !== print) addSeen.run(engine, rowKey, print)
						seen.set(engine, new Map(now))
					}
					if (seededNow === true) {
						seeded = true
						markSeeded.run()
					}
					database.exec("COMMIT")
				} catch (error) {
					database.exec("ROLLBACK")
					throw error
				}
			}).pipe(
				Effect.catchDefect((defect) => Effect.logError("Could not write the cookie store", defect)),
			),
	}
}

/**
 * Each profile's cookie store (`openStore`), opened for as long as its session is: on disk at `file`, under
 * the key `CookieKey` gives, or in memory without a file. A store whose key cannot be had is in memory for
 * the run, and the engines keep their own cookies on disk meanwhile.
 */
export class CookieStore extends Context.Service<
	CookieStore,
	{
		/** The store at `file`, or in memory without one, until the scope closes. */
		readonly open: (file: string | undefined) => Effect.Effect<ProfileCookies, never, Scope.Scope>
	}
>()("bark/CookieStore") {
	static readonly layer = Layer.effect(
		CookieStore,
		Effect.gen(function* () {
			const { key } = yield* CookieKey
			const memoryKey = randomBytes(32)
			return CookieStore.of({
				open: (file) =>
					Effect.gen(function* () {
						const used =
							file === undefined
								? undefined
								: yield* key.pipe(
										Effect.tapError((error) =>
											Effect.logWarning(
												"Cookies are kept in memory: no key for the cookie store",
												error,
											),
										),
										Effect.option,
									)
						const now = Date.now() / 1000
						const opening = Effect.try(() =>
							used?._tag === "Some"
								? openStore(file, used.value, now)
								: openStore(undefined, memoryKey, now),
						).pipe(
							Effect.tapError((error) =>
								Effect.logError(
									"Could not open the cookie store; it is in memory for now",
									error,
								),
							),
							Effect.orElseSucceed(() => openStore(undefined, memoryKey, now)),
						)
						return yield* Effect.acquireRelease(opening, (store) => Effect.sync(store.close))
					}),
			})
		}),
	)
}
