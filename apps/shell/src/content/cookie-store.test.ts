import { DatabaseSync } from "node:sqlite"
import type { CookieDetails } from "@bark/engine"
import { Effect, Exit, Layer } from "effect"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { cookieKey } from "./cookies.ts"
import { capture, type CookieRecord, type Fingerprint, plan } from "./cookie-store.ts"
import { CookieKey, CookieKeyFailed, ProfileStore, openStore } from "./profile-store.ts"

const NOW = 1_800_000_000
const DAY = 86_400

const cookie = (overrides: Partial<CookieDetails> = {}): CookieDetails => ({
	url: "https://www.example.com/",
	name: "session",
	value: "1",
	path: "/",
	secure: true,
	httpOnly: true,
	sameSite: "lax",
	expirationDate: NOW + DAY,
	...overrides,
})

const print: Fingerprint = (each) => `${each.value}@${each.expirationDate ?? ""}`

const record = (each: CookieDetails, overrides: Partial<CookieRecord> = {}): CookieRecord => ({
	cookie: each,
	created: NOW - DAY,
	modified: NOW - DAY,
	deleted: false,
	...overrides,
})

const recordsOf = (...each: ReadonlyArray<CookieRecord>) =>
	new Map(each.map((one) => [cookieKey(one.cookie), one]))
const seenOf = (...each: ReadonlyArray<CookieDetails>) =>
	new Map(each.map((one) => [cookieKey(one), print(one)]))

const key = () => new Uint8Array(32).fill(7)
const folders: Array<string> = []
const folder = () => {
	const made = mkdtempSync(join(tmpdir(), "bark-cookie-store-"))
	folders.push(made)
	return made
}
afterEach(() => {
	for (const each of folders.splice(0)) rmSync(each, { recursive: true, force: true })
})

describe("Taking an engine's changes into the store", () => {
	it("takes a cookie the engine has newly, and leaves one it has as Bark last saw it", () => {
		const fresh = cookie({ name: "fresh" })
		const known = cookie({ name: "known" })
		const { writes, seen } = capture(new Map(), seenOf(known), [fresh, known], NOW, print)
		expect([...writes.values()]).toEqual([{ cookie: fresh, created: NOW, modified: NOW, deleted: false }])
		expect(seen).toEqual(seenOf(fresh, known))
	})

	it("dates a changed value by the read, keeping when the store first had it", () => {
		const before = cookie({ value: "old" })
		const after = cookie({ value: "new" })
		const { writes } = capture(recordsOf(record(before)), seenOf(before), [after], NOW, print)
		expect(writes.get(cookieKey(after))).toEqual({
			cookie: after,
			created: NOW - DAY,
			modified: NOW,
			deleted: false,
		})
	})

	it("writes nothing for a value the engine took from the store", () => {
		const kept = cookie({})
		expect(capture(recordsOf(record(kept)), new Map(), [kept], NOW, print).writes.size).toBe(0)
	})

	it("keeps a cookie deleted in the engine as a tombstone, so the other engine's copy goes", () => {
		const signedIn = cookie({})
		const { writes, seen } = capture(recordsOf(record(signedIn)), seenOf(signedIn), [], NOW, print)
		expect(writes.get(cookieKey(signedIn))).toMatchObject({ deleted: true, modified: NOW })
		expect(seen.size).toBe(0)
	})

	it("counts a cookie that expired in the engine as deleted there", () => {
		const lapsed = cookie({ expirationDate: NOW - 1 })
		const { writes } = capture(recordsOf(record(lapsed)), seenOf(lapsed), [lapsed], NOW, print)
		expect(writes.get(cookieKey(lapsed))?.deleted).toBe(true)
	})

	it("keeps a newer value from the other engine when this one deletes the value it had", () => {
		const had = cookie({ value: "old" })
		const newer = cookie({ value: "new" })
		const { writes } = capture(recordsOf(record(newer)), seenOf(had), [], NOW, print)
		expect(writes.size).toBe(0)
	})

	it("never keeps a partitioned cookie or one for no web address", () => {
		const jar = [cookie({ partitioned: true }), cookie({ name: "ext", url: "chrome-extension://abc/" })]
		expect(capture(new Map(), new Map(), jar, NOW, print).writes.size).toBe(0)
	})

	it("keeps a session cookie, which never expires in the store", () => {
		const session = cookie({ expirationDate: undefined })
		expect(capture(new Map(), new Map(), [session], NOW + 1000 * DAY, print).writes.size).toBe(1)
	})
})

describe("Giving the store's cookies to an engine", () => {
	it("sets what the jar lacks or has another value of, and removes what the store deleted", () => {
		const missing = cookie({ name: "missing" })
		const stale = cookie({ name: "stale", value: "old" })
		const current = cookie({ name: "stale", value: "new" })
		const signedOut = cookie({ name: "signed-out" })
		const lapsed = cookie({ name: "lapsed", expirationDate: NOW - 1 })
		const records = recordsOf(
			record(missing),
			record(current),
			record(signedOut, { deleted: true }),
			record(lapsed),
		)
		const given = plan(records, [stale, signedOut, { ...lapsed, expirationDate: NOW + 1 }], NOW, print)
		expect(given.set).toEqual([missing, current])
		expect(given.remove.map((each) => each.name).toSorted()).toEqual(["lapsed", "signed-out"])
	})

	it("gives a host the cookies it gets: its own and its parent domain's, not a sibling's", () => {
		const own = cookie({ name: "own" })
		const parent = cookie({ name: "parent", domain: ".example.com" })
		const sibling = cookie({ name: "sibling", url: "https://app.example.com/" })
		const records = recordsOf(record(own), record(parent), record(sibling))
		expect(plan(records, [], NOW, print, "www.example.com").set).toEqual([own, parent])
		expect(plan(records, [], NOW, print).set).toHaveLength(3)
	})

	it("keeps __Host- and __Secure- cookies as they are: host-only, secure, at the root", () => {
		const host = cookie({ name: "__Host-id", domain: undefined, path: "/" })
		const secure = cookie({ name: "__Secure-id", domain: ".example.com" })
		const { writes } = capture(new Map(), new Map(), [host, secure], NOW, print)
		const given = plan(writes, [], NOW, print, "www.example.com").set
		expect(given).toEqual([host, secure])
		expect(given[0]?.domain).toBeUndefined()
	})

	it("does not offer again a value the engine refused", () => {
		const refused = cookie({})
		const records = recordsOf(record(refused))
		expect(plan(records, [], NOW, print, undefined, seenOf(refused)).set).toEqual([])
		const changed = cookie({ value: "2" })
		expect(plan(recordsOf(record(changed)), [], NOW, print, undefined, seenOf(refused)).set).toEqual([
			changed,
		])
	})
})

describe("The store on disk", () => {
	it("keeps records and what each engine had across a restart, encrypted", () =>
		Effect.gen(function* () {
			const file = join(folder(), "cookies.sqlite")
			const store = openStore(file, key(), NOW)
			const secret = cookie({ value: "a-very-secret-session-token" })
			const records = recordsOf(record(secret), record(cookie({ name: "gone" }), { deleted: true }))
			yield* store.cookies.commit(
				records,
				{ WebKit: new Map([[cookieKey(secret), store.cookies.fingerprint(secret)]]) },
				true,
			)
			store.close()
			expect(readFileSync(file).includes("a-very-secret-session-token")).toBe(false)
			const reopened = openStore(file, key(), NOW)
			expect(reopened.cookies.records()).toEqual(records)
			expect(reopened.cookies.seen("WebKit")).toEqual(
				new Map([[cookieKey(secret), reopened.cookies.fingerprint(secret)]]),
			)
			expect(reopened.cookies.seen("Chromium").size).toBe(0)
			expect(reopened.cookies.seeded()).toBe(true)
			reopened.close()
		}).pipe(Effect.runPromise))

	it("fingerprints a value with the key, never as the value itself", () => {
		const store = openStore(undefined, key(), NOW)
		const other = openStore(undefined, new Uint8Array(32).fill(9), NOW)
		const each = cookie({ value: "token" })
		expect(store.cookies.fingerprint(each)).not.toContain("token")
		expect(store.cookies.fingerprint(each)).not.toBe(other.cookies.fingerprint(each))
		expect(store.cookies.fingerprint(each)).not.toBe(
			store.cookies.fingerprint(cookie({ value: "token", expirationDate: NOW })),
		)
		expect(store.cookies.fingerprint(each)).not.toBe(
			store.cookies.fingerprint(cookie({ value: "token", sameSite: "strict" })),
		)
		expect(store.cookies.fingerprint(each)).not.toBe(
			store.cookies.fingerprint(cookie({ value: "token", secure: false })),
		)
		expect(store.cookies.fingerprint(each)).not.toBe(
			store.cookies.fingerprint(cookie({ value: "token", httpOnly: false })),
		)
	})

	it("sets aside a store another key made, and starts again", () =>
		Effect.gen(function* () {
			const dir = folder()
			const file = join(dir, "cookies.sqlite")
			const store = openStore(file, key(), NOW)
			yield* store.cookies.commit(recordsOf(record(cookie({}))), {}, true)
			store.close()
			const other = openStore(file, new Uint8Array(32).fill(1), NOW)
			expect(other.cookies.records().size).toBe(0)
			expect(other.cookies.seeded()).toBe(false)
			other.close()
			expect(readdirSync(dir)).toContain("cookies.sqlite.unreadable")
		}).pipe(Effect.runPromise))

	it("forgets old tombstones, and that an engine had a session cookie, once it restarts", () =>
		Effect.gen(function* () {
			const file = join(folder(), "cookies.sqlite")
			const store = openStore(file, key(), NOW)
			const session = cookie({ name: "session", expirationDate: undefined })
			const lasting = cookie({ name: "lasting" })
			const old = record(cookie({ name: "old" }), { deleted: true, modified: NOW - 31 * DAY })
			yield* store.cookies.commit(recordsOf(record(session), record(lasting), old), {
				WebKit: seenOf(session, lasting),
			})
			store.close()
			const reopened = openStore(file, key(), NOW)
			expect([...reopened.cookies.records().keys()].toSorted()).toEqual(
				[cookieKey(lasting), cookieKey(session)].toSorted(),
			)
			// WebKit drops session cookies as it quits: that is no sign-out, and the store gives them back.
			expect([...reopened.cookies.seen("WebKit").keys()]).toEqual([cookieKey(lasting)])
			reopened.close()
		}).pipe(Effect.runPromise))

	it("keeps a private profile's in memory and nothing on disk, and one without a key too", () =>
		Effect.gen(function* () {
			const dir = folder()
			const failing = Layer.succeed(CookieKey, {
				key: Effect.fail(new CookieKeyFailed({ cause: "No keychain" })),
			})
			const kept = yield* Effect.scoped(
				Effect.gen(function* () {
					const stores = yield* ProfileStore
					const memory = yield* stores.open(undefined)
					yield* memory.cookies.commit(recordsOf(record(cookie({}))), {})
					const keyless = yield* stores.open(join(dir, "cookies.sqlite"))
					yield* keyless.cookies.commit(recordsOf(record(cookie({}))), {})
					return memory.cookies.records().size + keyless.cookies.records().size
				}),
			).pipe(Effect.provide(ProfileStore.layer.pipe(Layer.provide(failing))))
			expect(kept).toBe(2)
			expect(readdirSync(dir)).toEqual([])
		}).pipe(Effect.runPromise))

	it("opens and closes a profile's store with its scope", async () => {
		const file = join(folder(), "cookies.sqlite")
		const exit = await Effect.scoped(
			Effect.gen(function* () {
				const stores = yield* ProfileStore
				const store = yield* stores.open(file)
				yield* store.cookies.commit(recordsOf(record(cookie({}))), {})
			}),
		).pipe(
			Effect.provide(ProfileStore.layer.pipe(Layer.provide(CookieKey.fixed(key())))),
			Effect.runPromiseExit,
		)
		expect(Exit.isSuccess(exit)).toBe(true)
		expect(existsSync(file)).toBe(true)
		// Closed again, as Windows deletes no file that is open.
		const reopened = openStore(file, key(), NOW)
		expect(reopened.cookies.records().size).toBe(1)
		reopened.close()
	})
})

it("backfills existing profiles and rolls back the log, records and checkpoints together", () =>
	Effect.gen(function* () {
		const file = join(folder(), "cookies.sqlite")
		const initial = openStore(file, key(), NOW)
		const saved = recordsOf(record(cookie()))
		yield* initial.cookies.commit(saved, { Servo: seenOf(cookie()) }, true)
		initial.close()
		const db = new DatabaseSync(file)
		db.exec("DROP TABLE changes")
		const store = openStore(file, key(), NOW)
		const batch = store.cookies.changesSince(0)
		expect(batch.records).toEqual(saved)
		db.exec(
			"CREATE TRIGGER reject_cookie BEFORE INSERT ON cookies BEGIN SELECT RAISE(ABORT, 'disk full'); END",
		)
		expect(
			yield* Effect.isFailure(
				store.cookies.commit(recordsOf(record(cookie({ value: "2" }))), { Servo: new Map() }),
			),
		).toBe(true)
		expect(store.cookies.records()).toEqual(saved)
		expect(store.cookies.seen("Servo")).toEqual(seenOf(cookie()))
		expect(store.cookies.changesSince(batch.revision).records.size).toBe(0)
		db.close()
		store.close()
	}).pipe(Effect.runPromise))
