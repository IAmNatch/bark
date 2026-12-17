import { type EngineSession, type Page, SessionFailed } from "@bark/engine"
import { ProfileId } from "@bark/protocol"
import { Deferred, Effect, Fiber, Option } from "effect"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runInNewContext } from "node:vm"
import { expect, it, onTestFinished } from "vitest"
import { openStore } from "../../content/profile-store.ts"
import { profileSiteData } from "../../content/site-data.ts"
import { inspectFrames, inspectStorage, isolatedStorage, tabStorage } from "./local-storage.ts"

const site = "https://site.test:8443"
const document = (url = site) => {
	const entries = new Map<string, string>()
	const window = {
		localStorage: {
			get length() {
				return entries.size
			},
			key: (index: number) => [...entries.keys()][index],
			getItem: (key: string) => entries.get(key) ?? null,
			setItem: (key: string, value: string) => entries.set(key, value),
			removeItem: (key: string) => entries.delete(key),
		},
	}
	const context = { window, top: window, location: { origin: url }, origin: url }
	// SAFETY: the storage driver needs only the live URL, lifetime and isolated evaluation.
	const page = {
		url: () => url,
		isDestroyed: () => false,
		runIsolated: (world: number, code: string) =>
			Effect.sync(() => {
				expect(world).toBeGreaterThan(0)
				return runInNewContext(code, context)
			}),
	} as unknown as Page
	return { page, context, entries }
}
const session = (
	clear: (operation: string) => Effect.Effect<void, SessionFailed> = () => Effect.void,
): EngineSession => ({
	profile: ProfileId.make("a"),
	localStorage: isolatedStorage,
	ready: Effect.void,
	clearCache: clear("cache"),
	clearSiteData: clear("sites"),
	clearData: (origin) => clear(origin ?? "all"),
	setPageMenu: Option.none(),
	download: () => {},
})
const database = () => {
	const root = mkdtempSync(join(tmpdir(), "bark-sites-"))
	const path = join(root, "profile.sqlite")
	const open = () => openStore(path, new Uint8Array(32).fill(5), Date.now() / 1000)
	let store = open()
	onTestFinished(() => {
		store.close()
		rmSync(root, { recursive: true, force: true })
	})
	return {
		get db() {
			return store.sites
		},
		restart: () => {
			store.close()
			store = open()
		},
		bytes: () => readFileSync(path),
	}
}
it("replicates local storage per origin, including deletes and restart, without leaking a redirected document", () => {
	const file = database()
	const sessions = new Map([
		["First", session()],
		["Second", session()],
	])
	const a = document(),
		b = document()
	return Effect.runPromise(
		Effect.gen(function* () {
			let sites = profileSiteData(file.db, sessions)
			yield* sites.restore
			a.entries.set("account", "secret-text")
			a.entries.set("__proto__", "'\\\n")
			yield* sites.sync("First", a.page)
			file.restart()
			expect(file.bytes().includes("secret-text")).toBe(false)
			expect(file.bytes().includes("site.test")).toBe(false)
			sites = profileSiteData(file.db, sessions)
			yield* sites.restore
			for (const url of ["https://site.test", "http://site.test:8443", "https://sub.site.test:8443"]) {
				const other = document(url)
				yield* sites.sync("Second", other.page)
				expect(other.entries.size).toBe(0)
			}
			b.context.location.origin = "https://other.test"
			yield* sites.sync("Second", b.page)
			expect(b.entries.size).toBe(0)
			b.context.location.origin = site
			yield* sites.sync("Second", b.page)
			expect(b.entries).toEqual(a.entries)
			b.entries.delete("account")
			b.entries.set("new", "1")
			yield* sites.sync("Second", b.page)
			yield* sites.sync("First", a.page)
			expect(a.entries).toEqual(b.entries)
			expect(a.entries.has("account")).toBe(false)
			yield* sites.clearCache
			expect(file.db.read("site:" + site)).toBeDefined()
			yield* sites.clearData(site)
			expect(file.db.read("site:" + site)).toBeUndefined()
		}),
	)
})
it("does not apply writes to a new origin or overwrite an intervening script write", () => {
	const { context, page, entries } = document()
	return Effect.runPromise(
		Effect.gen(function* () {
			entries.set("a", "fresh")
			expect(yield* isolatedStorage.apply(page, site, [["a", "old", null]])).toEqual(new Set())
			context.origin = "null"
			expect(
				yield* Effect.isFailure(isolatedStorage.apply(page, site, [["a", "fresh", "wrong"]])),
			).toBe(true)
			expect(entries.get("a")).toBe("fresh")
		}),
	)
})
it("replays origin and cache clears for an absent engine and retries failures only until acknowledged", () => {
	const file = database()
	const calls: string[] = []
	let online = false
	const other = session((op) =>
		Effect.suspend(() => {
			calls.push(op)
			return online ? Effect.void : Effect.fail(new SessionFailed({ cause: "offline" }))
		}),
	)
	const both = new Map([
		["First", session()],
		["Second", other],
	])
	const reopen = () => {
		file.restart()
		const sites = profileSiteData(file.db, both)
		return sites.restore.pipe(Effect.as(sites))
	}
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* profileSiteData(file.db, both).restore
			const single = profileSiteData(file.db, new Map([["First", session()]]))
			yield* single.restore
			yield* single.clearData(site)
			yield* single.clearCache
			expect(calls).toEqual([])
			const offline = yield* reopen()
			expect(offline.canReadCookies("Second")).toBe(false)
			expect(offline.canReadCookies("First")).toBe(true)
			expect(calls).toEqual([site, "cache"])
			online = true
			const restored = yield* reopen()
			expect(restored.canReadCookies("Second")).toBe(true)
			yield* reopen()
			expect(calls).toEqual([site, "cache", site, "cache"])
		}),
	)
})

it("hands tab data to one fresh page before startup and rejects redirects, frames and cleared transfers", () => {
	const source = document()
	const target = document()
	const f = database()
	const sessions = new Map(["A", "B"].map((name) => [name, { ...session(), sessionStorage: tabStorage }]))
	const sites = profileSiteData(f.db, sessions)
	Object.assign(source.context.window, { sessionStorage: source.context.window.localStorage })
	Object.assign(target.context.window, { sessionStorage: target.context.window.localStorage })
	source.entries.set("__proto__", "tab-secret")
	let script = ""
	const blank = {
		...target.page,
		url: () => "",
		runIsolated: (world: number, code: string, mode?: string) =>
			Effect.sync(() => {
				expect(mode).toBe("nextDocument")
				expect(world).toBeGreaterThan(0)
				script = code
			}),
	}
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			const send = () => sites.storage.capture("A", source.page, site + "/else", "B")
			expect(yield* sites.storage.capture("A", source.page, "https://other.test", "B")).toBeUndefined()
			const move = yield* send()
			if (!move) throw new Error("No handoff")
			yield* move(blank)
			const installed = script
			script = ""
			yield* move(blank)
			expect(script).toBe("")
			for (const context of [
				{ ...target.context, origin: "null" },
				{ ...target.context, top: {} },
				{
					...target.context,
					location: { origin: "https://other.test" },
					origin: "https://other.test",
				},
			])
				runInNewContext(installed, context)
			expect(target.entries.size).toBe(0)
			runInNewContext(installed, target.context)
			expect(target.entries).toEqual(source.entries)
			target.entries.set("__proto__", "later")
			runInNewContext(installed, target.context)
			expect(target.entries.get("__proto__")).toBe("later")
			const old = yield* send()
			yield* sites.clearData(site)
			if (old) yield* old(blank)
			expect(script).toBe("")
			expect(f.db.read("site:" + site)).toBeUndefined()
			expect(sites.storage.service.inventory()).toEqual([])
		}),
	)
})

it("observes first-party databases, worker registrations, files and caches without reading their contents", () => {
	const doc = document()
	const context = {
		...doc.context,
		localStorage: { length: 0 },
		indexedDB: { databases: async () => [{ name: "private-db" }] },
		navigator: {
			storage: {
				estimate: async () => ({ usage: 42, quota: 400, usageDetails: { fileSystem: 12 } }),
				persisted: async () => true,
			},
			serviceWorker: { getRegistrations: async () => [{ scope: "private-scope" }] },
		},
		caches: { keys: async () => ["private-cache"] },
	}
	const page = {
		...doc.page,
		runIsolated: (_world: number, code: string, mode?: string) =>
			Effect.promise(async () => {
				expect(mode).toBe("await")
				return await runInNewContext(code, context)
			}),
	}
	return Effect.runPromise(
		Effect.gen(function* () {
			expect(yield* inspectStorage(page, site)).toEqual({
				origin: site,
				partition: null,
				present: {
					LocalStorage: false,
					IndexedDB: true,
					ServiceWorker: true,
					CacheStorage: true,
					FileSystem: true,
				},
				usage: 42,
				quota: 400,
				persisted: true,
			})
			context.caches.keys = async () => {
				throw new Error("denied")
			}
			expect((yield* inspectStorage(page, site)).present.CacheStorage).toBeUndefined()
			context.origin = "null"
			expect(yield* Effect.isFailure(inspectStorage(page, site))).toBe(true)
		}),
	)
})

it("keeps encrypted engine and partition observations separate across restarts, errors and clears", () => {
	const f = database()
	const page = document().page
	let known: boolean | undefined = true
	const sessions = new Map(
		["Servo", "WebKit"].map((name) => [
			name,
			{
				...session(),
				inspectStorage: () =>
					Effect.succeed({
						origin: site,
						partition: null,
						present: known === undefined ? {} : { IndexedDB: known },
						usage: 0,
						quota: 800,
					}),
				storageInventory: Effect.succeed([
					{ origin: site, partition: "opaque-bucket", present: { ServiceWorker: true } },
				]),
			},
		]),
	)
	return Effect.runPromise(
		Effect.gen(function* () {
			let sites = profileSiteData(f.db, sessions)
			yield* sites.restore
			yield* sites.storage.refresh
			yield* sites.sync("Servo", page)
			known = undefined
			yield* sites.sync("Servo", page)
			expect(sites.storage.service.inventory(site + "/doc")).toHaveLength(3)
			f.restart()
			expect(f.bytes().includes("opaque-bucket")).toBe(false)
			expect(f.bytes().includes("site.test")).toBe(false)
			sites = profileSiteData(f.db, sessions)
			yield* sites.restore
			expect(sites.storage.service.inventory("https://site.test")).toEqual([])
			expect(sites.storage.service.inventory()).toContainEqual({
				engine: "Servo",
				origin: site,
				partition: null,
				kinds: ["IndexedDB"],
				usage: 0,
				quota: 800,
			})
			known = false
			yield* sites.sync("Servo", page)
			yield* sites.clearCache
			expect(sites.storage.service.inventory()).toHaveLength(2)
			yield* sites.clearData(site)
			expect(sites.storage.service.inventory()).toEqual([])
			yield* sites.storage.refresh
			yield* sites.clearSiteData
			expect(sites.storage.service.inventory()).toEqual([])
		}),
	)
})

it("evicts least recently used acknowledged mirrors without deleting native data or pending changes", () => {
	const f = database()
	const fixtures = [document(), document("https://b.test"), document("https://c.test")]
	const sessions = new Map([
		["A", session()],
		["B", session()],
	])
	const sites = profileSiteData(f.db, sessions)
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			for (const doc of fixtures) {
				doc.entries.set("draft", "offline")
				yield* sites.sync("A", doc.page)
			}
			const store = sites.storage.service
			expect(store.usage()).toBeGreaterThan(0)
			expect(yield* store.evict(0)).toBe(0)
			for (const doc of fixtures.slice(0, 2)) yield* sites.sync("B", doc.page)
			yield* sites.sync("A", fixtures[0]!.page)
			expect(yield* store.evict(store.usage() - 1)).toBeGreaterThan(0)
			expect(f.db.read("site:https://b.test")).toBeUndefined()
			expect(f.db.read("site:" + site)).toBeDefined()
			expect(f.db.read("site:https://c.test")).toBeDefined()
			expect(fixtures[1]!.entries.get("draft")).toBe("offline")
			const constrained = profileSiteData(f.db, sessions, undefined, {
				profileBytes: 10,
				originBytes: 1024,
			})
			yield* constrained.restore
			const next = document("https://new.test")
			next.entries.set("k", "v")
			yield* constrained.sync("A", next.page)
			expect(f.db.read("site:https://new.test")).toBeUndefined()
			expect(f.db.read("site:" + site)).toBeDefined()
			const small = profileSiteData(f.db, sessions, undefined, { profileBytes: 1024, originBytes: 10 })
			yield* small.restore
			yield* small.sync("A", next.page)
			expect(f.db.read("site:https://new.test")).toBeUndefined()
		}),
	)
})

it("scopes a child frame observation to its embedding site and clears the matching scope", () => {
	const f = database()
	const sites = profileSiteData(f.db, new Map([["A", { ...session(), inspectFrames }]]))
	const embed = (url: string) => ({
		...document(url).page,
		runInFrames: (code: string, gesture: boolean) =>
			Effect.promise(async () => {
				expect(gesture).toBe(false)
				const frame = {
					...document().context,
					top: {},
					location: { origin: site, protocol: "https:" },
					indexedDB: { databases: async () => [{}] },
				}
				return await Promise.all([
					runInNewContext(code, frame),
					runInNewContext(code, { ...frame, origin: "null" }),
					null,
				])
			}),
	})
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			const first = "https://first.test"
			const second = "https://second.test"
			for (const top of [first, second]) yield* sites.storage.inspectFrames("A", embed(top))
			const storage = sites.storage.service
			expect(storage.inventory(site)).toHaveLength(2)
			yield* sites.clearData(first)
			expect(storage.inventory(site)).toEqual([
				{ engine: "A", origin: site, partition: "embedded:" + second, kinds: ["IndexedDB"] },
			])
			yield* sites.clearData(site)
			expect(storage.inventory()).toEqual([])
		}),
	)
})

it("discards a late inspection when site data was cleared during the read", () => {
	const f = database()
	return Effect.runPromise(
		Effect.gen(function* () {
			const reading = yield* Deferred.make<void>()
			const finish = yield* Deferred.make<void>()
			const engine = {
				...session(),
				inspectStorage: () =>
					Deferred.succeed(reading, undefined).pipe(
						Effect.andThen(Deferred.await(finish)),
						Effect.as({ origin: site, partition: null, present: { IndexedDB: true } }),
					),
			}
			const sites = profileSiteData(f.db, new Map([["A", engine]]))
			yield* sites.restore
			const current = document().page
			const pending = yield* Effect.forkChild(sites.storage.inspect("A", current))
			yield* Deferred.await(reading)
			yield* sites.clearData(site)
			yield* Deferred.succeed(finish, undefined)
			yield* Fiber.join(pending)
			expect(sites.storage.service.inventory()).toEqual([])
			yield* sites.storage.inspect("A", current)
			expect(sites.storage.service.inventory(site)).toHaveLength(1)
		}),
	)
})
