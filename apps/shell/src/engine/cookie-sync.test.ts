import { describe, expect, it } from "vitest"
import { type CookieDetails, type EngineCapability, SessionFailed } from "@bark/engine"
import { EngineId } from "@bark/protocol"
import { Deferred, Effect, Fiber } from "effect"
import { type CookieStore, makeCookieSync, planSync } from "./cookie-sync.ts"
import { cookieKey, cookiesForUrl } from "./cookies.ts"

const cookie = (name: string, value = "1", overrides: Partial<CookieDetails> = {}): CookieDetails => ({
	url: "https://www.example.com/",
	name,
	value,
	domain: ".example.com",
	path: "/",
	secure: true,
	httpOnly: true,
	sameSite: "lax",
	...overrides,
})

const ALL: ReadonlyArray<EngineCapability> = ["CookieRead", "CookieWrite", "CookieDelete"]

/** An engine's cookie store in memory, which can refuse cookies by name. */
const jar = (
	engine: string,
	initial: ReadonlyArray<CookieDetails>,
	options: {
		readonly refuse?: ReadonlyArray<string>
		readonly capabilities?: ReadonlyArray<EngineCapability>
	} = {},
) => {
	let cookies = [...initial]
	const store: CookieStore = {
		engine: EngineId.make(engine),
		capabilities: new Set(options.capabilities ?? ALL),
		session: {
			cookiesFor: (url) => Effect.sync(() => cookiesForUrl(cookies, url)),
			setCookie: (set) =>
				options.refuse?.includes(set.name)
					? Effect.fail(new SessionFailed({ cause: "Refused" }))
					: Effect.sync(() => {
							cookies = [...cookies.filter((each) => cookieKey(each) !== cookieKey(set)), set]
						}),
			removeCookie: (gone) =>
				Effect.sync(() => {
					cookies = cookies.filter((each) => cookieKey(each) !== cookieKey(gone))
				}),
		},
	}
	return { store, names: () => cookies.map(({ name, value }) => `${name}=${value}`).sort() }
}

const URL = "https://www.example.com/watch"
const siteOf = (url: string) => new globalThis.URL(url).hostname
const chromium = EngineId.make("Chromium")
const webKit = EngineId.make("WebKit")

describe("Cookie sync between engines", () => {
	it("mirrors the source exactly: what it lacks is deleted from the target", () => {
		const plan = planSync([cookie("a", "new")], [cookie("a", "old"), cookie("b")], undefined, "Mirror")
		expect(plan.write.map(({ value }) => value)).toEqual(["new"])
		expect(plan.remove.map(({ name }) => name)).toEqual(["b"])
	})

	it("merges by the baseline: a cookie deleted in either engine since they agreed is not brought back", () => {
		const baseline = new Set([cookieKey(cookie("session")), cookieKey(cookie("theme"))])
		// The source signed out (no `session`), and the target dropped `theme` itself; `fresh` is new.
		const plan = planSync(
			[cookie("theme"), cookie("fresh")],
			[cookie("session"), cookie("own")],
			baseline,
			"Merge",
		)
		expect(plan.write.map(({ name }) => name)).toEqual(["fresh"])
		expect(plan.remove.map(({ name }) => name)).toEqual(["session"])
		// Without a baseline, nothing in the target is taken for deleted.
		expect(planSync([cookie("a")], [cookie("b")], undefined, "Merge").remove).toEqual([])
	})

	it("leaves partitioned cookies where they are", () => {
		const partitioned = cookie("chip", "1", { partitionKey: "https://top.example" })
		const plan = planSync(
			[partitioned],
			[cookie("other", "1", { partitionKey: "https://top.example" })],
			undefined,
			"Mirror",
		)
		expect(plan.write).toEqual([])
		expect(plan.remove).toEqual([])
	})

	it("carries a sign-out: a merge after the source deleted its cookie deletes it in the target", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const from = jar("Chromium", [cookie("session")])
				const into = jar("WebKit", [])
				const sync = makeCookieSync([from.store, into.store], siteOf)
				yield* sync.sync(chromium, webKit, URL, "Merge")
				expect(into.names()).toEqual(["session=1"])
				// Signed out in Chromium.
				yield* from.store.session.removeCookie(cookie("session"))
				yield* sync.sync(chromium, webKit, URL, "Merge")
				expect(into.names()).toEqual([])
			}),
		))

	it("tries every cookie and fails with how many the target refused, never their values", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const from = jar("Chromium", [cookie("__Host-a", "secret"), cookie("b")])
				const into = jar("WebKit", [], { refuse: ["__Host-a"] })
				const sync = makeCookieSync([from.store, into.store], siteOf)
				const error = yield* Effect.flip(sync.sync(chromium, webKit, URL, "Mirror"))
				expect(error).toMatchObject({ _tag: "MigrationFailed", operation: "Write", failed: 1 })
				expect(JSON.stringify(error)).not.toContain("secret")
				expect(into.names()).toEqual(["b=1"])
			}),
		))

	it("says a sync can run only when both engines declare what it needs", () => {
		const both = jar("Chromium", [])
		const reader = jar("WebKit", [], { capabilities: ["CookieRead"] })
		const none = jar("Ladybird", [], { capabilities: [] })
		const sync = makeCookieSync([both.store, reader.store, none.store], siteOf)
		const ladybird = EngineId.make("Ladybird")
		expect(sync.canSync(webKit, chromium)).toBe(true)
		expect(sync.canSync(chromium, webKit)).toBe(false)
		expect(sync.canSync(chromium, ladybird)).toBe(false)
		expect(sync.canSync(ladybird, chromium)).toBe(false)
	})

	it("refuses to sync into an engine that cannot delete cookies", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const from = jar("Chromium", [cookie("a")])
				const into = jar("WebKit", [], { capabilities: ["CookieRead", "CookieWrite"] })
				const sync = makeCookieSync([from.store, into.store], siteOf)
				const error = yield* Effect.flip(sync.sync(chromium, webKit, URL, "Merge"))
				expect(error).toMatchObject({ _tag: "UnsupportedOperation", operation: "CookieDelete" })
				expect(into.names()).toEqual([])
			}),
		))

	it("runs one sync of a site at a time", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const gate = yield* Deferred.make<void>()
				let reading = 0
				let most = 0
				const slow = jar("Chromium", [cookie("a")])
				const from: CookieStore = {
					...slow.store,
					session: {
						...slow.store.session,
						cookiesFor: (url) =>
							Effect.gen(function* () {
								reading += 1
								most = Math.max(most, reading)
								yield* Deferred.await(gate)
								reading -= 1
								return yield* slow.store.session.cookiesFor(url)
							}),
					},
				}
				const into = jar("WebKit", [])
				const sync = makeCookieSync([from, into.store], siteOf)
				const first = yield* Effect.forkChild(sync.sync(chromium, webKit, URL, "Merge"))
				const second = yield* Effect.forkChild(sync.sync(chromium, webKit, URL, "Merge"))
				yield* Effect.yieldNow
				yield* Deferred.succeed(gate, undefined)
				yield* Fiber.join(first)
				yield* Fiber.join(second)
				expect(most).toBe(1)
			}),
		))
})
