/** One encrypted database per profile, with separate keys and accessors for cookies and site data.
 * The file keeps its historical name so existing profiles open in place.
 */
import type { CookieRecord, Fingerprint, ProfileCookies } from "./cookie-store.ts"
import { type EngineName, SessionFailed } from "@bark/engine"
import { Context, Data, Effect, Layer, Schema, type Scope } from "effect"
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto"
import { existsSync, mkdirSync, renameSync } from "node:fs"
import { dirname } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { siteDatabase, type SiteDatabase } from "./site-database.ts"
import { Cookie } from "./cookies.ts"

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

interface ProfileDatabase {
	readonly cookies: ProfileCookies
	readonly sites: SiteDatabase
	readonly close: () => void
}

/** How long a tombstone is kept: long enough for every engine's copy to have gone. */
const TOMBSTONE_DAYS = 30

/** Whether a jar is as it was last seen, which nearly every sync finds. */
const samePrints = (before: ReadonlyMap<string, string>, now: ReadonlyMap<string, string>) => {
	if (before.size !== now.size) return false
	for (const [key, print] of now) if (before.get(key) !== print) return false
	return true
}

/** Past this many fingerprints the ones kept start over, so values long replaced are let go. */
const PRINTS_KEPT = 16_384

/** Separate encryption and fingerprint keys derived from the OS-protected profile key. */
const keysOf = (key: Uint8Array) => ({
	sites: Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "bark site storage", 32)),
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
	readonly revision: number
}

/**
 * Opens a store at `file` (made if it is not there), or in memory without one, with `key`. A file that
 * the key does not open (the keychain's item was made again) is set aside as `<file>.unreadable` and a new
 * store begins, which is seeded from the engines again.
 */
export const openStore = (file: string | undefined, key: Uint8Array, now: number): ProfileDatabase => {
	const keys = keysOf(key)
	const legacyFingerprint: Fingerprint = (cookie) =>
		createHmac("sha256", keys.print)
			.update(
				`${cookie.value}\0${cookie.expirationDate === undefined ? "" : Math.floor(cookie.expirationDate)}`,
			)
			.digest("base64url")
			.slice(0, 22)
	/**
	 * The fingerprints worked out, by what each is of: a sync asks for every cookie's in every jar, and nearly
	 * all are as they were. In memory alone, as the cookies are.
	 */
	const prints = new Map<string, string>()
	/** And by cookie, for a jar that gives the same ones at each read (`replicaReader`). */
	const printOf = new WeakMap<Parameters<Fingerprint>[0], string>()
	const fingerprint: Fingerprint = (cookie) => {
		const kept = printOf.get(cookie)
		if (kept !== undefined) return kept
		const print = printOfText(cookie)
		printOf.set(cookie, print)
		return print
	}
	const printOfText: Fingerprint = (cookie) => {
		const text = `${cookie.value}\0${cookie.expirationDate === undefined ? "" : Math.floor(cookie.expirationDate)}\0${cookie.sameSite}\0${cookie.secure ? 1 : 0}\0${cookie.httpOnly ? 1 : 0}`
		const known = prints.get(text)
		if (known !== undefined) return known
		const print = "v2:" + createHmac("sha256", keys.print).update(text).digest("base64url").slice(0, 22)
		if (prints.size >= PRINTS_KEPT) prints.clear()
		prints.set(text, print)
		return print
	}
	const matchesSeen = (cookie: Parameters<Fingerprint>[0], seenPrint: string) =>
		seenPrint.startsWith("v2:")
			? fingerprint(cookie) === seenPrint
			: legacyFingerprint(cookie) === seenPrint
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
			CREATE TABLE IF NOT EXISTS changes (
				revision INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE NOT NULL
			);
			CREATE TABLE IF NOT EXISTS seen (
				engine TEXT NOT NULL, key TEXT NOT NULL, print TEXT NOT NULL, revision INTEGER,
				PRIMARY KEY (engine, key)
			);
		`)
		const seenColumns = database.prepare("PRAGMA table_info(seen)").all()
		if (!seenColumns.some((col) => col["name"] === "revision"))
			database.exec("ALTER TABLE seen ADD COLUMN revision INTEGER")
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

	// Backfill pre-log stores once. Keep only the newest event per key, pointing at
	// the encrypted record. Superseded values never go into the log.
	database.exec(`
		DELETE FROM changes WHERE key NOT IN (SELECT key FROM cookies);
		INSERT INTO changes (key) SELECT key FROM cookies WHERE key NOT IN (SELECT key FROM changes);
		UPDATE seen SET revision = COALESCE((SELECT revision FROM changes WHERE changes.key = seen.key), 0)
		WHERE revision IS NULL;
	`)
	const append = database.prepare("INSERT OR REPLACE INTO changes (key) VALUES (?)")
	const replay = database.prepare("SELECT revision, key FROM changes WHERE revision > ? ORDER BY revision")
	const recordRevisions = new Map<string, number>()
	for (const row of database.prepare("SELECT key, revision FROM changes").all())
		recordRevisions.set(String(row["key"]), Number(row["revision"]))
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
	const seen = new Map<EngineName, Map<string, string>>()
	const seenRevisions = new Map<EngineName, Map<string, number>>()
	for (const row of database.prepare("SELECT engine, key, print, revision FROM seen").all()) {
		// SAFETY: the columns are the table's, as made above.
		const each = row as unknown as SeenRow
		const record = records.get(each.key)
		// A session cookie is gone from an engine once it quits, which is no sign-out: it is not counted
		// as seen there, so the store gives it back rather than removing it.
		if (record !== undefined && !record.deleted && record.cookie.expirationDate === undefined) continue
		const jar = seen.get(each.engine) ?? new Map<string, string>()
		jar.set(each.key, each.print)
		seen.set(each.engine, jar)
		const revs = seenRevisions.get(each.engine) ?? new Map<string, number>()
		revs.set(each.key, Number(each.revision ?? 0))
		seenRevisions.set(each.engine, revs)
	}
	let seeded = database.prepare("SELECT value FROM meta WHERE name = 'seeded'").get() !== undefined

	const upsert = database.prepare(
		"INSERT OR REPLACE INTO cookies (key, sealed, created, modified, deleted) VALUES (?, ?, ?, ?, ?)",
	)
	const forgetSeen = database.prepare("DELETE FROM seen WHERE engine = ? AND key = ?")
	const addSeen = database.prepare(
		"INSERT OR REPLACE INTO seen (engine, key, print, revision) VALUES (?, ?, ?, ?)",
	)
	const markSeeded = database.prepare("INSERT OR REPLACE INTO meta (name, value) VALUES ('seeded', '1')")

	const index = (key: string) => createHmac("sha256", keys.print).update(key).digest("base64url")
	const siteCipher = (key: string) => createHmac("sha256", keys.sites).update(key).digest()
	return {
		sites: siteDatabase(database, {
			index,
			seal: (key, value) => encrypt(siteCipher(key), value),
			open: (key, value) => decrypt(siteCipher(key), value),
		}),
		close: () => database.close(),
		cookies: {
			records: () => records,
			changesSince: (revision) => {
				const changed = new Map<string, CookieRecord>()
				for (const row of replay.all(revision)) {
					revision = Number(row["revision"])
					const key = String(row["key"])
					const record = records.get(key)
					if (record) changed.set(key, record)
				}
				return { revision, records: changed }
			},
			seen: (engine) => seen.get(engine) ?? new Map(),
			recordRevision: (key) => recordRevisions.get(key) ?? 0,
			seenRevision: (engine, key) => seenRevisions.get(engine)?.get(key) ?? 0,
			fingerprint,
			matchesSeen,
			seeded: () => seeded,

			commit: (writes, seenNow, seededNow) =>
				Effect.sync(() => {
					const nextRecordRevisions = new Map<string, number>()
					const nextSeenRevisions = new Map<EngineName, Map<string, number>>()
					database.exec("BEGIN")
					try {
						for (const [rowKey, record] of writes) {
							const info = append.run(rowKey)
							nextRecordRevisions.set(rowKey, Number(info.lastInsertRowid))
							upsert.run(
								rowKey,
								encrypt(keys.cipher, JSON.stringify(record.cookie)),
								record.created,
								record.modified,
								record.deleted ? 1 : 0,
							)
						}
						for (const [engine, now] of Object.entries(seenNow)) {
							if (now === undefined) continue
							// Only what changed is written: most of a jar is as it was.
							const known = seen.get(engine)
							if (known !== undefined && samePrints(known, now)) continue
							const before = known ?? new Map<string, string>()
							const beforeRevs = seenRevisions.get(engine) ?? new Map<string, number>()
							const revs = new Map<string, number>()
							for (const rowKey of before.keys())
								if (!now.has(rowKey)) forgetSeen.run(engine, rowKey)
							for (const [rowKey, print] of now) {
								if (before.get(rowKey) !== print) {
									const rev =
										nextRecordRevisions.get(rowKey) ?? recordRevisions.get(rowKey) ?? 0
									addSeen.run(engine, rowKey, print, rev)
									revs.set(rowKey, rev)
								} else {
									revs.set(rowKey, beforeRevs.get(rowKey) ?? 0)
								}
							}
							nextSeenRevisions.set(engine, revs)
						}
						if (seededNow) markSeeded.run()
						database.exec("COMMIT")
					} catch (error) {
						database.exec("ROLLBACK")
						throw error
					}
					for (const [key, record] of writes) records.set(key, record)
					for (const [key, rev] of nextRecordRevisions) recordRevisions.set(key, rev)
					for (const [engine, now] of Object.entries(seenNow))
						if (now && nextSeenRevisions.has(engine)) seen.set(engine, new Map(now))
					for (const [engine, revs] of nextSeenRevisions) seenRevisions.set(engine, revs)
					if (seededNow) seeded = true
				}).pipe(Effect.catchDefect((cause) => Effect.fail(new SessionFailed({ cause })))),
		},
	}
}

/**
 * Each profile's content store (`openStore`), opened for as long as its session is: on disk at `file`, under
 * the key `CookieKey` gives, or in memory without a file. A store whose key cannot be had is in memory for
 * the run, and the engines keep their own cookies on disk meanwhile.
 */
export class ProfileStore extends Context.Service<
	ProfileStore,
	{
		/** The store at `file`, or in memory without one, until the scope closes. */
		readonly open: (file: string | undefined) => Effect.Effect<ProfileDatabase, never, Scope.Scope>
	}
>()("bark/ProfileStore") {
	static readonly layer = Layer.effect(
		ProfileStore,
		Effect.gen(function* () {
			const { key } = yield* CookieKey
			const memoryKey = randomBytes(32)
			return ProfileStore.of({
				open: (file) =>
					Effect.gen(function* () {
						const used =
							file === undefined
								? undefined
								: yield* key.pipe(
										Effect.tapError((error) =>
											Effect.logWarning(
												"Profile content is kept in memory because the encryption key is unavailable",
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
									"Could not open the profile database. Using memory for this run",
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
