import { replicaReader } from "./profile-cookies.ts"
import { type CookieDetails, type EngineName, SessionFailed } from "@bark/engine"
import { Effect } from "effect"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { cookieKey } from "./cookies.ts"
import { openStore } from "./profile-store.ts"
import { type Jar, makeCookieSync } from "./cookie-sync.ts"

const DAY = 86_400

const cookie = (name: string, value: string, overrides: Partial<CookieDetails> = {}): CookieDetails => ({
	url: "https://www.example.com/",
	name,
	value,
	domain: ".example.com",
	path: "/",
	secure: true,
	httpOnly: true,
	sameSite: "lax",
	expirationDate: 2_000_000_000,
	...overrides,
})

/**
 * An engine's jar in memory, as the engines keep theirs: a cookie replaces the one of its key, one already
 * expired by `clock` deletes it or is not read, and `refuses` says which the engine will not take.
 */
const memoryJar = (clock: () => number, refuses: (cookie: CookieDetails) => boolean) => {
	const live = (each: CookieDetails) => each.expirationDate === undefined || each.expirationDate > clock()
	const cookies = new Map<string, CookieDetails>()
	let unreadable = false
	const jar: Jar = {
		read: Effect.suspend(() =>
			unreadable
				? Effect.fail(new SessionFailed({ cause: "Not running" }))
				: Effect.succeed([...cookies.values()].filter(live)),
		),
		write: (list) =>
			Effect.sync(() => {
				for (const each of list) {
					if (refuses(each)) continue
					if (!live(each)) cookies.delete(cookieKey(each))
					else cookies.set(cookieKey(each), each)
				}
			}),
	}
	return {
		jar,
		set: (...list: ReadonlyArray<CookieDetails>) => {
			for (const each of list) cookies.set(cookieKey(each), each)
		},
		remove: (name: string) => {
			for (const [key, each] of cookies) if (each.name === name) cookies.delete(key)
		},
		value: (name: string) => [...cookies.values()].filter(live).find((each) => each.name === name)?.value,
		names: () =>
			[...cookies.values()]
				.filter(live)
				.map((each) => each.name)
				.toSorted(),
		unreadable: (now: boolean) => {
			unreadable = now
		},
	}
}

const folders: Array<string> = []
afterEach(() => {
	for (const each of folders.splice(0)) rmSync(each, { recursive: true, force: true })
})

/** A profile's store and both its jars, with a clock the test moves. */
const setup = (options: { readonly file?: string; readonly refuses?: EngineName } = {}) =>
	Effect.gen(function* () {
		let now = 1_800_000_000
		const store = openStore(options.file, new Uint8Array(32).fill(3), now)
		const refusing = (engine: EngineName) => (each: CookieDetails) =>
			options.refuses === engine && each.name.startsWith("refused")
		const chromium = memoryJar(() => now, refusing("Chromium"))
		const webKit = memoryJar(() => now, refusing("WebKit"))
		const sync = yield* makeCookieSync(
			store.cookies,
			{ Chromium: chromium.jar, WebKit: webKit.jar },
			() => now,
		)
		return {
			store,
			chromium,
			webKit,
			sync,
			later: (seconds = 10) => {
				now += seconds
			},
		}
	})

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(effect)

describe("Both engines as copies of Bark's cookie store", () => {
	it("seeds the store once from both jars, Chromium's winning a cookie both have", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, store } = yield* setup()
				chromium.set(cookie("SID", "imported"), cookie("locale", "en"))
				webKit.set(cookie("SID", "logged-out"), cookie("theme", "dark"))
				yield* sync.sync({ last: "WebKit" })
				expect(store.cookies.seeded()).toBe(true)
				expect(webKit.value("SID")).toBe("imported")
				expect(chromium.names()).toEqual(["SID", "locale", "theme"])
				expect(webKit.names()).toEqual(["SID", "locale", "theme"])
			}),
		))

	it("does not seed from a jar it could not read, and seeds once both can be", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, store } = yield* setup()
				chromium.set(cookie("SID", "imported"))
				webKit.unreadable(true)
				yield* sync.sync()
				expect(store.cookies.seeded()).toBe(false)
				webKit.unreadable(false)
				yield* sync.sync()
				expect(webKit.value("SID")).toBe("imported")
			}),
		))

	it("gives WebKit a sign-in made in Chromium before it loads the site, across hosts", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, later } = yield* setup()
				yield* sync.sync()
				later()
				chromium.set(
					cookie("SID", "google", { url: "https://accounts.google.com/", domain: ".google.com" }),
					cookie("auth_token", "x", { url: "https://x.com/", domain: ".x.com" }),
				)
				yield* sync.sync({ url: "https://accounts.google.com/signin", last: "WebKit" })
				expect(webKit.names()).toEqual(["SID"])
				yield* sync.sync({ url: "https://x.com/home", last: "WebKit" })
				expect(webKit.names()).toEqual(["SID", "auth_token"])
			}),
		))

	it("gives Chromium a sign-in made in WebKit", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, later } = yield* setup()
				yield* sync.sync()
				later()
				webKit.set(
					cookie("user_session", "webkit", { url: "https://github.com/", domain: undefined }),
				)
				yield* sync.sync()
				expect(chromium.value("user_session")).toBe("webkit")
			}),
		))

	it("carries a sign-out in either engine to the other, and never signs it back in", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, later, store } = yield* setup()
				chromium.set(cookie("SID", "1"), cookie("other", "1"))
				yield* sync.sync()
				expect(webKit.value("SID")).toBe("1")
				later()
				webKit.remove("SID")
				yield* sync.sync({ url: "https://www.example.com/", last: "WebKit" })
				expect(chromium.value("SID")).toBeUndefined()
				expect(store.cookies.records().get(cookieKey(cookie("SID", "1")))?.deleted).toBe(true)
				later()
				yield* sync.sync()
				expect(chromium.value("SID")).toBeUndefined()
				expect(webKit.value("SID")).toBeUndefined()
				// And the other way.
				later()
				chromium.remove("other")
				yield* sync.sync()
				expect(webKit.value("other")).toBeUndefined()
			}),
		))

	it("signs back in after a sign-out when a site sets the cookie again", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, later } = yield* setup()
				chromium.set(cookie("SID", "1"))
				yield* sync.sync()
				later()
				chromium.remove("SID")
				yield* sync.sync()
				later()
				webKit.set(cookie("SID", "2"))
				yield* sync.sync()
				expect(chromium.value("SID")).toBe("2")
			}),
		))

	it("lets the last writer win: a change after another replaces it, and `last` wins a tie", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, later } = yield* setup()
				chromium.set(cookie("SID", "1"))
				yield* sync.sync()
				later()
				chromium.set(cookie("SID", "chromium"))
				yield* sync.sync()
				later()
				webKit.set(cookie("SID", "webkit"))
				yield* sync.sync()
				expect(chromium.value("SID")).toBe("webkit")
				// Both changed it since the last sync: the engine named last wins, in both.
				later()
				chromium.set(cookie("SID", "chromium 2"))
				webKit.set(cookie("SID", "webkit 2"))
				yield* sync.sync({ last: "Chromium" })
				expect(webKit.value("SID")).toBe("chromium 2")
				later()
				chromium.set(cookie("SID", "chromium 3"))
				webKit.set(cookie("SID", "webkit 3"))
				yield* sync.sync({ last: "WebKit" })
				expect(chromium.value("SID")).toBe("webkit 3")
			}),
		))

	it("takes a refused cookie for no sign-out, and does not offer it again", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, later, store } = yield* setup({ refuses: "WebKit" })
				chromium.set(cookie("refused", "1"), cookie("taken", "1"))
				yield* sync.sync()
				expect(webKit.names()).toEqual(["taken"])
				later()
				yield* sync.sync()
				expect(chromium.value("refused")).toBe("1")
				expect(store.cookies.records().get(cookieKey(cookie("refused", "1")))?.deleted).toBe(false)
			}),
		))

	it("takes a cookie that expired for gone, and never gives it back", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, later, store } = yield* setup()
				chromium.set(cookie("short", "1", { expirationDate: 1_800_000_100 }))
				yield* sync.sync()
				expect(webKit.value("short")).toBe("1")
				later(1000)
				yield* sync.sync()
				expect(store.cookies.records().get(cookieKey(cookie("short", "1")))?.deleted).toBe(true)
				expect(webKit.value("short")).toBeUndefined()
				expect(chromium.value("short")).toBeUndefined()
			}),
		))

	it("gives both engines a cookie the browser imports, as the newest", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, later } = yield* setup()
				webKit.set(cookie("SID", "old"))
				yield* sync.sync()
				later()
				yield* sync.put([cookie("SID", "imported")])
				yield* sync.sync()
				expect(chromium.value("SID")).toBe("imported")
				expect(webKit.value("SID")).toBe("imported")
			}),
		))

	it("forgets a site's cookies when its data is cleared, and every site's without one", () =>
		run(
			Effect.gen(function* () {
				const { chromium, webKit, sync, later } = yield* setup()
				chromium.set(
					cookie("a", "1"),
					cookie("b", "1", { url: "https://other.com/", domain: ".other.com" }),
					cookie("c", "1", { url: "https://app.other.com/", domain: undefined }),
				)
				yield* sync.sync()
				later()
				yield* sync.forget("other.com")
				yield* sync.sync()
				expect(chromium.names()).toEqual(["a"])
				expect(webKit.names()).toEqual(["a"])
				later()
				yield* sync.forget()
				yield* sync.sync()
				expect(chromium.names()).toEqual([])
			}),
		))

	it("gives WebKit back the session cookies it drops as it quits, and keeps them in Chromium", () =>
		run(
			Effect.gen(function* () {
				const dir = mkdtempSync(join(tmpdir(), "bark-cookie-sync-"))
				folders.push(dir)
				const file = join(dir, "cookies.sqlite")
				const first = yield* setup({ file })
				first.chromium.set(cookie("session", "1", { expirationDate: undefined }))
				yield* first.sync.sync()
				expect(first.webKit.value("session")).toBe("1")
				first.store.close()
				// Bark starts again: Chromium kept its session cookies, and WebKit did not.
				const second = yield* setup({ file })
				second.chromium.set(cookie("session", "1", { expirationDate: undefined }))
				yield* second.sync.sync()
				expect(second.webKit.value("session")).toBe("1")
				expect(second.chromium.value("session")).toBe("1")
				second.store.close()
			}),
		))
})

it("replays a compacted log to a returning third replica across site-only sync and restart", () =>
	run(
		Effect.gen(function* () {
			const dir = mkdtempSync(join(tmpdir(), "bark-replay-"))
			folders.push(dir)
			const file = join(dir, "cookies.sqlite")
			const key = new Uint8Array(32).fill(4)
			const clock = () => 1_800_000_000
			const local = memoryJar(clock, () => false)
			const remote = memoryJar(clock, () => false)
			const offline = memoryJar(clock, () => false)
			const jars = { Gecko: local.jar, Servo: remote.jar, Third: offline.jar }
			const store = openStore(file, key, clock())
			const sync = yield* makeCookieSync(store.cookies, jars, clock)
			local.set(cookie("SID", "first"))
			remote.set(cookie("SID", "second"))
			offline.unreadable(true)
			yield* sync.sync()
			expect(store.cookies.seeded()).toBe(false)
			offline.unreadable(false)
			yield* sync.sync()
			expect(offline.value("SID")).toBe("first")
			const start = store.cookies.changesSince(0).revision
			offline.unreadable(true)
			local.set(cookie("SID", "superseded"))
			yield* sync.sync()
			remote.set(cookie("SID", "newest"))
			yield* sync.sync({ url: "https://another.test/" })
			expect(local.value("SID")).toBe("superseded")
			const latest = store.cookies.changesSince(start)
			expect(latest.revision).toBeGreaterThan(start)
			expect([...latest.records.values()].map((record) => record.cookie.value)).toEqual(["newest"])
			yield* sync.sync()
			expect(local.value("SID")).toBe("newest")
			yield* sync.forget()
			yield* sync.sync()
			store.close()
			const reopened = openStore(file, key, clock())
			expect(reopened.cookies.seen("Third").size).toBe(1)
			expect(reopened.cookies.seen("Chromium").size).toBe(0)
			expect(
				[...reopened.cookies.changesSince(latest.revision).records.values()].map(
					(record) => record.deleted,
				),
			).toEqual([true])
			offline.unreadable(false)
			const resumed = yield* makeCookieSync(reopened.cookies, jars, clock)
			yield* resumed.sync()
			expect(offline.names()).toEqual([])
			expect(yield* resumed.cookies).toEqual([])
			reopened.close()
		}),
	))

it("applies incremental cookie changes and resets after a missed cursor without losing unrelated keys", () => {
	const a = cookie("a", "1"),
		b = cookie("b", "2")
	const reads: Array<string | null> = []
	const reader = replicaReader({
		read: Effect.succeed([b]),
		write: () => Effect.void,
		changes: (after) =>
			Effect.sync(() => {
				reads.push(after)
				switch (reads.length) {
					case 1:
						return { base: null, cursor: "1", cookies: [a, b] }
					case 2:
						return { base: "1", cursor: "2", cookies: [{ ...a, value: "3" }] }
					case 3:
						return { base: "2", cursor: "3", cookies: [{ ...a, expirationDate: 1 }] }
					case 4:
						return { base: "unknown", cursor: "5", cookies: [a] }
					default:
						return { base: null, cursor: "6", cookies: [a] }
				}
			}),
	})
	return Effect.runPromise(
		Effect.gen(function* () {
			expect(yield* reader).toEqual([a, b])
			expect(yield* reader).toEqual([{ ...a, value: "3" }, b])
			expect(yield* reader).toEqual([b])
			expect(yield* reader).toEqual([b])
			expect(yield* reader).toEqual([a])
			expect(reads).toEqual([null, "1", "2", "3", null])
		}),
	)
})
