import { type EngineSession, type Page, SessionFailed } from "@bark/engine"
import { ProfileId } from "@bark/protocol"
import { Deferred, Effect, Exit, Fiber, Option } from "effect"
import { TestClock } from "effect/testing"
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

it("prepares pending localStorage alongside sessionStorage before startup in one nextDocument script", () => {
	const f = database()
	const source = document()
	const target = document()
	const targetSession = new Map<string, string>()
	Object.assign(target.context.window, {
		sessionStorage: {
			get length() {
				return targetSession.size
			},
			key: (index: number) => [...targetSession.keys()][index],
			getItem: (key: string) => targetSession.get(key) ?? null,
			setItem: (key: string, value: string) => targetSession.set(key, value),
			removeItem: (key: string) => targetSession.delete(key),
		},
	})
	const sessions = new Map(["A", "B"].map((name) => [name, { ...session(), sessionStorage: tabStorage }]))
	const sites = profileSiteData(f.db, sessions)
	let script = ""
	const blank = {
		...target.page,
		url: () => "",
		runIsolated: (_world: number, code: string, mode?: string) =>
			Effect.sync(() => {
				expect(mode).toBe("nextDocument")
				script = code
			}),
	}
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			source.entries.set("auth", "token-1")
			yield* sites.sync("A", source.page)
			// Engine B has never synced this origin: prepareLocal delivers its entries pre-startup.
			yield* sites.prepareLocal("B", blank, site + "/app")
			expect(script).not.toBe("")
			runInNewContext(script, target.context)
			expect(target.entries.get("auth")).toBe("token-1")
			// Once B syncs, prepareLocal installs no script (no pending diffs).
			yield* sites.sync("B", target.page)
			script = ""
			yield* sites.prepareLocal("B", blank, site + "/app")
			expect(script).toBe("")
			// Combined sessionStorage + localStorage deletion runs in one script.
			source.entries.delete("auth")
			source.entries.set("theme", "dark")
			yield* sites.sync("A", source.page)
			const combined = sites.storage.transfer(
				"B",
				site + "/app",
				[["step", "2"]],
				sites.pendingLocal("B", site),
			)
			expect(combined).toBeDefined()
			script = ""
			yield* combined!(blank)
			runInNewContext(script, target.context)
			expect(targetSession.get("step")).toBe("2")
			expect(target.entries.has("auth")).toBe(false)
			expect(target.entries.get("theme")).toBe("dark")
		}),
	)
})

it("waits for an in-flight localStorage apply before native clear so cleared data is never restored", () => {
	const f = database()
	const a = document()
	const b = document()
	a.entries.set("auth", "secret")
	return Effect.runPromise(
		Effect.gen(function* () {
			const applying = yield* Deferred.make<void>()
			const release = yield* Deferred.make<void>()
			const order: string[] = []
			const sessionB: EngineSession = {
				...session((op) =>
					Effect.sync(() => {
						order.push("clear:" + op)
						b.entries.clear()
					}),
				),
				localStorage: {
					...isolatedStorage,
					apply: (page, origin, edits) =>
						Deferred.succeed(applying, undefined).pipe(
							Effect.andThen(Deferred.await(release)),
							Effect.andThen(isolatedStorage.apply(page, origin, edits)),
							Effect.tap(() =>
								Effect.sync(() => {
									order.push("apply")
								}),
							),
						),
				},
			}
			const sites = profileSiteData(
				f.db,
				new Map([
					["A", session()],
					["B", sessionB],
				]),
			)
			yield* sites.restore
			yield* sites.sync("A", a.page)
			const syncFiber = yield* Effect.forkChild(sites.sync("B", b.page))
			yield* Deferred.await(applying)
			const clearFiber = yield* Effect.forkChild(sites.clearData(site))
			// Yield a couple turns to ensure clear is blocked on the in-flight apply barrier.
			yield* Effect.yieldNow
			yield* Effect.yieldNow
			expect(order).toEqual([])
			yield* Deferred.succeed(release, undefined)
			yield* Fiber.join(clearFiber)
			yield* Fiber.join(syncFiber)
			expect(order).toEqual(["apply", "clear:" + site])
			expect(b.entries.size).toBe(0)
			expect(f.db.read("site:" + site)).toBeUndefined()
			// Subsequent sync must not resurrect cleared keys.
			yield* sites.sync("B", b.page)
			expect(f.db.read("site:" + site)).toBeUndefined()
			expect(b.entries.size).toBe(0)
		}),
	)
})

it("discards stale out-of-order snapshots so an earlier delayed read never overwrites newer values", () => {
	const f = database()
	const a = document()
	const b = document()
	return Effect.runPromise(
		Effect.gen(function* () {
			const firstStarted = yield* Deferred.make<void>()
			const finishFirst = yield* Deferred.make<void>()
			let reads = 0
			const sessionA: EngineSession = {
				...session(),
				localStorage: {
					...isolatedStorage,
					read: () => {
						reads++
						if (reads === 1)
							return Deferred.succeed(firstStarted, undefined).pipe(
								Effect.andThen(Deferred.await(finishFirst)),
								Effect.as([["auth", "stale"]] as const),
							)
						return Effect.succeed([["auth", "new"]] as const)
					},
				},
			}
			const sites = profileSiteData(
				f.db,
				new Map([
					["A", sessionA],
					["B", session()],
				]),
			)
			yield* sites.restore
			const slow = yield* Effect.forkChild(sites.sync("A", a.page))
			yield* Deferred.await(firstStarted)
			// Newer snapshot commits auth=new while earlier read is still in flight.
			yield* sites.sync("A", a.page)
			yield* Deferred.succeed(finishFirst, undefined)
			yield* Fiber.join(slow)
			yield* sites.sync("B", b.page)
			expect(b.entries.get("auth")).toBe("new")
		}),
	)
})

it("applies pre-startup localStorage edits conditionally without clobbering intervening destination writes", () => {
	const f = database()
	const a = document()
	const b = document()
	const sessions = new Map(["A", "B"].map((name) => [name, { ...session(), sessionStorage: tabStorage }]))
	const sites = profileSiteData(f.db, sessions)
	let script = ""
	const blank = {
		...b.page,
		url: () => "",
		runIsolated: (_world: number, code: string, mode?: string) =>
			Effect.sync(() => {
				expect(mode).toBe("nextDocument")
				script = code
			}),
	}
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			a.entries.set("auth", "v1")
			a.entries.set("removed", "old")
			a.entries.set("updated", "old")
			yield* sites.sync("A", a.page)
			yield* sites.sync("B", b.page)
			// Engine A updates auth, adds fresh & added, and deletes removed & updated.
			a.entries.set("auth", "v2")
			a.entries.set("fresh", "yes")
			a.entries.set("added", "from-a")
			a.entries.delete("removed")
			a.entries.delete("updated")
			yield* sites.sync("A", a.page)
			// Before the new tab opens on B, another tab on B already mutated auth, added, and updated.
			b.entries.set("auth", "v3-live")
			b.entries.set("added", "from-b-live")
			b.entries.set("updated", "kept-live")
			yield* sites.prepareLocal("B", blank, site + "/app")
			expect(script).not.toBe("")
			runInNewContext(script, b.context)
			expect(b.entries.get("auth")).toBe("v3-live")
			expect(b.entries.get("added")).toBe("from-b-live")
			expect(b.entries.get("updated")).toBe("kept-live")
			expect(b.entries.get("fresh")).toBe("yes")
			expect(b.entries.has("removed")).toBe(false)
		}),
	)
})

it("invalidates storage transfers across capture gaps and cancels already-installed nextDocument scripts on clear", () => {
	const f = database()
	const source = document()
	const target = document()
	Object.assign(source.context.window, { sessionStorage: source.context.window.localStorage })
	Object.assign(target.context.window, { sessionStorage: target.context.window.localStorage })
	source.entries.set("step", "1")
	const sessions = new Map(["A", "B"].map((name) => [name, { ...session(), sessionStorage: tabStorage }]))
	const sites = profileSiteData(f.db, sessions)
	const scripts: string[] = []
	const blank = {
		...target.page,
		url: () => "",
		runIsolated: (_world: number, code: string, mode?: string) =>
			Effect.sync(() => {
				expect(mode).toBe("nextDocument")
				scripts.push(code)
			}),
	}
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			// Interleaving 1: clearData happens between captureEntries completing and transfer() being called.
			const started = sites.storage.currentGeneration()
			const entries = yield* sites.storage.captureEntries("A", source.page, site + "/app", "B", started)
			expect(entries).toEqual([["step", "1"]])
			yield* sites.clearData(site)
			expect(sites.storage.transfer("B", site + "/app", entries, [], started)).toBeUndefined()

			// Interleaving 2: clearData happens after nextDocument script is installed, before navigation commits.
			const move = yield* sites.storage.capture("A", source.page, site + "/app", "B")
			expect(move).toBeDefined()
			yield* move!(blank)
			expect(scripts).toHaveLength(1)
			expect(scripts[0]).not.toBe("")
			yield* sites.clearData(site)
			expect(scripts).toHaveLength(2)
			expect(scripts[1]).toBe("")
		}),
	)
})

it("falls back safely without throwing when a mirrored localStorage row is corrupt", () => {
	const f = database()
	const target = document()
	const sessions = new Map(["A", "B"].map((name) => [name, { ...session(), sessionStorage: tabStorage }]))
	const sites = profileSiteData(f.db, sessions)
	let installed = 0
	const blank = {
		...target.page,
		url: () => "",
		runIsolated: () =>
			Effect.sync(() => {
				installed++
			}),
	}
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			f.db.mirror("site:" + site, "{corrupt-json", true, 1024 * 1024, false)
			expect(sites.pendingLocal("B", site + "/app")).toEqual([])
			yield* sites.prepareLocal("B", blank, site + "/app")
			expect(installed).toBe(0)
		}),
	)
})

it("keeps a clear pending and replays it when an in-flight localStorage apply exceeds the clear wait timeout", () => {
	const f = database()
	const a = document()
	const b = document()
	a.entries.set("auth", "secret")
	return Effect.runPromise(
		Effect.gen(function* () {
			const applying = yield* Deferred.make<void>()
			const release = yield* Deferred.make<void>()
			const cleared: string[] = []
			const sessionB: EngineSession = {
				...session((op) =>
					Effect.sync(() => {
						cleared.push(op)
						b.entries.clear()
					}),
				),
				localStorage: {
					...isolatedStorage,
					apply: (page, origin, edits) =>
						Deferred.succeed(applying, undefined).pipe(
							Effect.andThen(Deferred.await(release)),
							Effect.andThen(isolatedStorage.apply(page, origin, edits)),
						),
				},
			}
			const sites = profileSiteData(
				f.db,
				new Map([
					["A", session()],
					["B", sessionB],
				]),
			)
			yield* sites.restore
			yield* sites.sync("A", a.page)
			const syncFiber = yield* Effect.forkChild(sites.sync("B", b.page))
			yield* Deferred.await(applying)
			const clearFiber = yield* Effect.forkChild(sites.clearData(site))
			yield* Effect.yieldNow
			// Advance past clear's 2s wait while native apply is still hanging.
			yield* TestClock.adjust("2 seconds")
			const firstClear = yield* Fiber.await(clearFiber)
			expect(Exit.isFailure(firstClear)).toBe(true)
			expect(cleared).toEqual([])
			expect(sites.canReadCookies("B")).toBe(false)

			// Late native apply now lands after the timed-out clear attempt, writing "secret" into B.
			yield* Deferred.succeed(release, undefined)
			yield* Fiber.join(syncFiber)
			expect(b.entries.get("auth")).toBe("secret")
			// Pending clear blocks B from re-importing the stale key into the profile DB.
			yield* sites.sync("B", b.page)
			expect(f.db.read("site:" + site)).toBeUndefined()

			// Replaying clearData (or restore) once the write settled now clears B and succeeds.
			yield* sites.clearData(site)
			expect(cleared).toEqual([site])
			expect(b.entries.size).toBe(0)
			expect(sites.canReadCookies("B")).toBe(true)
		}).pipe(Effect.provide(TestClock.layer())),
	)
})

it("serializes overlapping localStorage applies per replica so null->v1 and null->v2 never revert v2", () => {
	const f = database()
	const a = document()
	const b = document()
	return Effect.runPromise(
		Effect.gen(function* () {
			const applyingFirst = yield* Deferred.make<void>()
			const releaseFirst = yield* Deferred.make<void>()
			let applyCount = 0
			const sessionB: EngineSession = {
				...session(),
				localStorage: {
					...isolatedStorage,
					apply: (page, origin, edits) => {
						applyCount++
						if (applyCount === 1)
							return Deferred.succeed(applyingFirst, undefined).pipe(
								Effect.andThen(Deferred.await(releaseFirst)),
								Effect.andThen(isolatedStorage.apply(page, origin, edits)),
							)
						return isolatedStorage.apply(page, origin, edits)
					},
				},
			}
			const sites = profileSiteData(
				f.db,
				new Map([
					["A", session()],
					["B", sessionB],
				]),
			)
			yield* sites.restore
			// A commits v1; B starts applying null -> v1 and pauses mid-apply.
			a.entries.set("auth", "v1")
			yield* sites.sync("A", a.page)
			const first = yield* Effect.forkChild(sites.sync("B", b.page))
			yield* Deferred.await(applyingFirst)

			// While B's null->v1 apply is in flight, A advances to v2 and a second sync starts on B.
			a.entries.set("auth", "v2")
			yield* sites.sync("A", a.page)
			const second = yield* Effect.forkChild(sites.sync("B", b.page))
			yield* Effect.yieldNow
			yield* Effect.yieldNow
			expect(applyCount).toBe(1)

			// Release first apply; second sync proceeds cleanly after first commits its v1 checkpoint.
			yield* Deferred.succeed(releaseFirst, undefined)
			yield* Fiber.join(first)
			yield* Fiber.join(second)

			// Subsequent syncs on both engines must converge on v2, never reverting to v1.
			yield* sites.sync("B", b.page)
			yield* sites.sync("A", a.page)
			expect(b.entries.get("auth")).toBe("v2")
			expect(a.entries.get("auth")).toBe("v2")
		}),
	)
})

it("prevents a stale prepared startup script from reverting newer replicated state", () => {
	const f = database()
	const a = document()
	const b = document()
	const sessions = new Map(["A", "B"].map((name) => [name, { ...session(), sessionStorage: tabStorage }]))
	const sites = profileSiteData(f.db, sessions)
	let script = ""
	let blankUrl = ""
	const blank = {
		...b.page,
		url: () => blankUrl,
		runIsolated: (_world: number, code: string, mode?: string) =>
			Effect.sync(() => {
				expect(mode).toBe("nextDocument")
				script = code
			}),
	}
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			// Both engines converge on v1.
			a.entries.set("auth", "v1")
			yield* sites.sync("A", a.page)
			yield* sites.sync("B", b.page)

			// A advances to v2; B prepares startup script v1 -> v2.
			a.entries.set("auth", "v2")
			yield* sites.sync("A", a.page)
			yield* sites.prepareLocal("B", blank, site + "/app")
			expect(script).not.toBe("")

			// Before B navigates, A advances to v3.
			a.entries.set("auth", "v3")
			yield* sites.sync("A", a.page)

			// B navigates and executes the stale v1 -> v2 prepared script.
			blankUrl = site + "/app"
			runInNewContext(script, b.context)
			expect(b.entries.get("auth")).toBe("v2")

			// Next sync recognizes v2 as the stale prepared write rather than a user mutation; v3 wins.
			yield* sites.sync("B", b.page)
			yield* sites.sync("A", a.page)
			expect(b.entries.get("auth")).toBe("v3")
			expect(a.entries.get("auth")).toBe("v3")

			// Once the prepared script is gone and synced, a genuine later edit to v2 still propagates.
			b.entries.set("auth", "v2")
			yield* sites.sync("B", b.page)
			yield* sites.sync("A", a.page)
			expect(a.entries.get("auth")).toBe("v2")
		}),
	)
})

it("fails clear and retains tracking when cancelling a prepared script fails", () => {
	const f = database()
	const source = document()
	const target = document()
	Object.assign(source.context.window, { sessionStorage: source.context.window.localStorage })
	source.entries.set("secret", "1")
	let failCancel = true
	let cancelCalls = 0
	const clearedB: string[] = []
	const sessionB: EngineSession = {
		...session((op) =>
			Effect.sync(() => {
				clearedB.push(op)
			}),
		),
		sessionStorage: {
			...tabStorage,
			cancel: (page) =>
				Effect.suspend(() => {
					cancelCalls++
					if (failCancel) return Effect.fail(new SessionFailed({ cause: "devtools busy" }))
					return tabStorage.cancel!(page)
				}),
		},
	}
	const sessions = new Map<string, EngineSession>([
		["A", { ...session(), sessionStorage: tabStorage }],
		["B", sessionB],
	])
	const sites = profileSiteData(f.db, sessions)
	const blank = {
		...target.page,
		url: () => "",
		runIsolated: () => Effect.void,
	}
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			const move = yield* sites.storage.capture("A", source.page, site + "/app", "B")
			expect(move).toBeDefined()
			yield* move!(blank)

			// First clear fails because cancelling the prepared nextDocument script fails; B stays pending.
			expect(yield* Effect.isFailure(sites.clearData(site))).toBe(true)
			expect(cancelCalls).toBe(1)
			expect(clearedB).toEqual([])
			expect(sites.canReadCookies("B")).toBe(false)

			// Retrying clear once cancel succeeds removes the tracked script and completes B's native clear.
			failCancel = false
			yield* sites.clearData(site)
			expect(cancelCalls).toBe(2)
			expect(clearedB).toEqual([site])
			expect(sites.canReadCookies("B")).toBe(true)
		}),
	)
})

it("still clears all current engines when persisted pending-clear metadata is corrupt", () => {
	const f = database()
	const cleared: string[] = []
	const sessions = new Map([
		[
			"A",
			session((op) =>
				Effect.sync(() => {
					cleared.push("A:" + op)
				}),
			),
		],
		[
			"B",
			session((op) =>
				Effect.sync(() => {
					cleared.push("B:" + op)
				}),
			),
		],
	])
	return Effect.runPromise(
		Effect.gen(function* () {
			f.db.savePending("{not-valid-pending-json")
			const sites = profileSiteData(f.db, sessions)
			yield* sites.restore
			yield* sites.clearData(site)
			expect(cleared).toEqual(["A:" + site, "B:" + site])
			expect(JSON.parse(f.db.read("pending")!)).toEqual([
				["A", []],
				["B", []],
			])
		}),
	)
})

it("keeps a clear pending when an in-flight localStorage apply hits its own 10s timeout before a late native write", () => {
	const f = database()
	const a = document()
	const b = document()
	a.entries.set("auth", "secret")
	return Effect.runPromise(
		Effect.gen(function* () {
			const applying = yield* Deferred.make<void>()
			const never = yield* Deferred.make<void>()
			const clearedB: string[] = []
			const makeSessionB = (hangApply: boolean): EngineSession => ({
				...session((op) =>
					Effect.sync(() => {
						clearedB.push(op)
						b.entries.clear()
					}),
				),
				localStorage: {
					...isolatedStorage,
					apply: (page, origin, edits) =>
						hangApply
							? Deferred.succeed(applying, undefined).pipe(
									Effect.andThen(Deferred.await(never)),
									Effect.as(new Set<string>()),
								)
							: isolatedStorage.apply(page, origin, edits),
				},
			})
			const sites = profileSiteData(
				f.db,
				new Map([
					["A", session()],
					["B", makeSessionB(true)],
				]),
			)
			yield* sites.restore
			yield* sites.sync("A", a.page)
			const syncFiber = yield* Effect.forkChild(sites.sync("B", b.page))
			yield* Deferred.await(applying)

			// Clear begins right before adapter.apply hits its 10s timeout.
			yield* TestClock.adjust("9 seconds")
			const clearFiber = yield* Effect.forkChild(sites.clearData(site))
			yield* Effect.yieldNow
			yield* TestClock.adjust("1 second")
			yield* Fiber.join(syncFiber)
			const firstClear = yield* Fiber.await(clearFiber)
			expect(Exit.isFailure(firstClear)).toBe(true)
			expect(clearedB).toEqual([])
			expect(sites.canReadCookies("B")).toBe(false)

			// Late native write lands after the 10s timeout; same-session clear stays pending and sync stays blocked.
			b.entries.set("auth", "secret")
			expect(yield* Effect.isFailure(sites.clearData(site))).toBe(true)
			yield* sites.sync("B", b.page)
			expect(f.db.read("site:" + site)).toBeUndefined()

			// On restart, the durably persisted clear replays cleanly and wipes the late native write.
			f.restart()
			const reopened = profileSiteData(
				f.db,
				new Map([
					["A", session()],
					["B", makeSessionB(false)],
				]),
			)
			yield* reopened.restore
			expect(clearedB).toEqual([site])
			expect(b.entries.size).toBe(0)
			expect(reopened.canReadCookies("B")).toBe(true)
		}).pipe(Effect.provide(TestClock.layer())),
	)
})

it("enforces script cancellation barriers inside drain so unrelated clearCache cannot acknowledge a pending origin clear", () => {
	const f = database()
	const source = document()
	const target = document()
	Object.assign(source.context.window, { sessionStorage: source.context.window.localStorage })
	source.entries.set("secret", "1")
	let failCancel = true
	let cancelCalls = 0
	const clearedB: string[] = []
	const sessionB: EngineSession = {
		...session((op) =>
			Effect.sync(() => {
				clearedB.push(op)
			}),
		),
		sessionStorage: {
			...tabStorage,
			cancel: (page) =>
				Effect.suspend(() => {
					cancelCalls++
					if (failCancel) return Effect.fail(new SessionFailed({ cause: "devtools busy" }))
					return tabStorage.cancel!(page)
				}),
		},
	}
	const sites = profileSiteData(
		f.db,
		new Map<string, EngineSession>([
			["A", { ...session(), sessionStorage: tabStorage }],
			["B", sessionB],
		]),
	)
	const blank = { ...target.page, url: () => "", runIsolated: () => Effect.void }
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			const move = yield* sites.storage.capture("A", source.page, site + "/app", "B")
			yield* move!(blank)

			expect(yield* Effect.isFailure(sites.clearData(site))).toBe(true)
			expect(cancelCalls).toBe(1)
			expect(clearedB).toEqual([])

			// Unrelated clearCache must retry cancellation and must NOT acknowledge the pending origin clear.
			expect(yield* Effect.isFailure(sites.clearCache)).toBe(true)
			expect(cancelCalls).toBe(2)
			expect(clearedB).toEqual(["cache"])
			expect(sites.canReadCookies("B")).toBe(false)

			// Once cancellation succeeds, draining retries cancel and clears the origin.
			failCancel = false
			yield* sites.clearCache
			expect(cancelCalls).toBe(3)
			expect(clearedB).toEqual(["cache", site, "cache"])
			expect(sites.canReadCookies("B")).toBe(true)
		}),
	)
})

it("keeps cancellation tracking when prepare times out so a subsequent clear still cancels the page", () => {
	const f = database()
	const a = document()
	const target = document()
	a.entries.set("auth", "secret")
	return Effect.runPromise(
		Effect.gen(function* () {
			const never = yield* Deferred.make<void>()
			let cancelCalls = 0
			const sessionB: EngineSession = {
				...session(),
				sessionStorage: {
					...tabStorage,
					prepare: () => Deferred.await(never),
					cancel: () =>
						Effect.sync(() => {
							cancelCalls++
						}),
				},
			}
			const sites = profileSiteData(
				f.db,
				new Map<string, EngineSession>([
					["A", { ...session(), sessionStorage: tabStorage }],
					["B", sessionB],
				]),
			)
			const blank = { ...target.page, url: () => "", runIsolated: () => Effect.void }
			yield* sites.restore
			yield* sites.sync("A", a.page)
			const prepFiber = yield* Effect.forkChild(sites.prepareLocal("B", blank, site + "/app"))
			yield* Effect.yieldNow
			yield* TestClock.adjust("2 seconds")
			yield* Fiber.join(prepFiber)

			yield* sites.clearData(site)
			expect(cancelCalls).toBe(1)
		}).pipe(Effect.provide(TestClock.layer())),
	)
})

it("tracks clear generations per origin so clearing an unrelated origin never invalidates another origin's checkpoint ack", () => {
	const f = database()
	const a = document()
	const b = document()
	const otherOrigin = "https://unrelated.test"
	return Effect.runPromise(
		Effect.gen(function* () {
			const applying = yield* Deferred.make<void>()
			const release = yield* Deferred.make<void>()
			let firstApply = true
			const sessionB: EngineSession = {
				...session(),
				localStorage: {
					...isolatedStorage,
					apply: (page, origin, edits) => {
						if (firstApply && origin === site) {
							firstApply = false
							return Deferred.succeed(applying, undefined).pipe(
								Effect.andThen(Deferred.await(release)),
								Effect.andThen(isolatedStorage.apply(page, origin, edits)),
							)
						}
						return isolatedStorage.apply(page, origin, edits)
					},
				},
			}
			const sites = profileSiteData(
				f.db,
				new Map([
					["A", session()],
					["B", sessionB],
				]),
			)
			yield* sites.restore
			a.entries.set("auth", "v1")
			yield* sites.sync("A", a.page)
			const syncB = yield* Effect.forkChild(sites.sync("B", b.page))
			yield* Deferred.await(applying)

			// While B is applying v1 on `site`, A advances `site` to v2 and an unrelated origin is cleared.
			a.entries.set("auth", "v2")
			yield* sites.sync("A", a.page)
			yield* sites.clearData(otherOrigin)

			// Release B's apply on `site`; its v1 checkpoint ack must still commit so v2 wins next sync.
			yield* Deferred.succeed(release, undefined)
			yield* Fiber.join(syncB)
			yield* sites.sync("B", b.page)
			yield* sites.sync("A", a.page)
			expect(b.entries.get("auth")).toBe("v2")
			expect(a.entries.get("auth")).toBe("v2")
		}),
	)
})

it("allows genuine v3->v2 site edits to propagate even while an older blank page still holds a prepared v1->v2 script", () => {
	const f = database()
	const a = document()
	const b = document()
	const sessions = new Map(["A", "B"].map((name) => [name, { ...session(), sessionStorage: tabStorage }]))
	const sites = profileSiteData(f.db, sessions)
	const blank = { ...b.page, url: () => "", runIsolated: () => Effect.void }
	return Effect.runPromise(
		Effect.gen(function* () {
			yield* sites.restore
			a.entries.set("auth", "v1")
			yield* sites.sync("A", a.page)
			yield* sites.sync("B", b.page)

			// Prepare v1 -> v2 on a blank page that stays blank.
			a.entries.set("auth", "v2")
			yield* sites.sync("A", a.page)
			yield* sites.prepareLocal("B", blank, site + "/app")

			// Both replicas advance to v3 via open tabs while `blank` is still blank.
			a.entries.set("auth", "v3")
			yield* sites.sync("A", a.page)
			yield* sites.sync("B", b.page)
			expect(b.entries.get("auth")).toBe("v3")

			// Genuine v3 -> v2 edit on B must propagate to A (not be suppressed by stale v1->v2 expectation).
			b.entries.set("auth", "v2")
			yield* sites.sync("B", b.page)
			yield* sites.sync("A", a.page)
			expect(a.entries.get("auth")).toBe("v2")
		}),
	)
})

it("keeps prepared transition tracking when a prepared v1->v2 script runs between read and a skipped v1->v3 apply", () => {
	const f = database()
	const a = document()
	const b = document()
	let script = ""
	let blankUrl = ""
	const blank = {
		...b.page,
		url: () => blankUrl,
		runIsolated: (_world: number, code: string, mode?: string) =>
			Effect.sync(() => {
				expect(mode).toBe("nextDocument")
				script = code
			}),
	}
	return Effect.runPromise(
		Effect.gen(function* () {
			const applying = yield* Deferred.make<void>()
			const release = yield* Deferred.make<void>()
			let pauseNextApply = false
			const sessionB: EngineSession = {
				...session(),
				sessionStorage: tabStorage,
				localStorage: {
					...isolatedStorage,
					apply: (page, origin, edits) =>
						pauseNextApply
							? Deferred.succeed(applying, undefined).pipe(
									Effect.andThen(Deferred.await(release)),
									Effect.andThen(isolatedStorage.apply(page, origin, edits)),
								)
							: isolatedStorage.apply(page, origin, edits),
				},
			}
			const sites = profileSiteData(
				f.db,
				new Map<string, EngineSession>([
					["A", { ...session(), sessionStorage: tabStorage }],
					["B", sessionB],
				]),
			)
			yield* sites.restore
			a.entries.set("auth", "v1")
			yield* sites.sync("A", a.page)
			yield* sites.sync("B", b.page)

			// Prepare v1 -> v2 on blank page for B, then advance A to v3.
			a.entries.set("auth", "v2")
			yield* sites.sync("A", a.page)
			yield* sites.prepareLocal("B", blank, site + "/app")
			expect(script).not.toBe("")
			a.entries.set("auth", "v3")
			yield* sites.sync("A", a.page)

			// An open tab on B reads v1, plans v1 -> v3, and pauses before conditional apply runs.
			pauseNextApply = true
			const syncB = yield* Effect.forkChild(sites.sync("B", b.page))
			yield* Deferred.await(applying)

			// Between read and apply, `blank` navigates and runs its stale v1 -> v2 prepared script.
			blankUrl = site + "/app"
			runInNewContext(script, b.context)
			expect(b.entries.get("auth")).toBe("v2")

			// Conditional v1 -> v3 apply sees v2 != v1 and skips; prepared expectation must NOT be pruned.
			pauseNextApply = false
			yield* Deferred.succeed(release, undefined)
			yield* Fiber.join(syncB)

			// Next sync sees v2 against checkpoint v1, recognizes the stale prepared script, and applies v3.
			yield* sites.sync("B", b.page)
			yield* sites.sync("A", a.page)
			expect(b.entries.get("auth")).toBe("v3")
			expect(a.entries.get("auth")).toBe("v3")
		}),
	)
})

it("never lets budget eviction reset revision ordering for an in-flight delayed read", () => {
	const f = database()
	const a = document()
	const b = document()
	const filler1 = document("https://filler1.test")
	const filler2 = document("https://filler2.test")
	return Effect.runPromise(
		Effect.gen(function* () {
			const firstStarted = yield* Deferred.make<void>()
			const releaseFirst = yield* Deferred.make<void>()
			let siteReads = 0
			const sessionA: EngineSession = {
				...session(),
				localStorage: {
					...isolatedStorage,
					read: (page, origin) => {
						if (origin === site) {
							siteReads++
							if (siteReads === 1)
								return Deferred.succeed(firstStarted, undefined).pipe(
									Effect.andThen(Deferred.await(releaseFirst)),
									Effect.as([["auth", "stale"]] as const),
								)
							return Effect.succeed([["auth", "new"]] as const)
						}
						return isolatedStorage.read(page, origin)
					},
				},
			}
			// Small profileBytes budget so syncing filler2 triggers automatic budget eviction of filler1.
			const sites = profileSiteData(
				f.db,
				new Map([
					["A", sessionA],
					["B", session()],
				]),
				undefined,
				{ profileBytes: 300, originBytes: 250 },
			)
			yield* sites.restore
			filler1.entries.set("k", "x".repeat(40))
			yield* sites.sync("A", filler1.page)
			yield* sites.sync("B", filler1.page)

			// Start slow delayed read for `site` (which has no persisted DB row yet).
			const slow = yield* Effect.forkChild(sites.sync("A", a.page))
			yield* Deferred.await(firstStarted)

			// Unrelated automatic budget eviction runs while `site`'s delayed read is in flight.
			filler2.entries.set("k", "y".repeat(40))
			yield* sites.sync("A", filler2.page)
			yield* sites.sync("B", filler2.page)

			// Newer read for `site` commits auth=new; releasing the delayed read must NOT overwrite it.
			yield* sites.sync("A", a.page)
			yield* Deferred.succeed(releaseFirst, undefined)
			yield* Fiber.join(slow)
			yield* sites.sync("B", b.page)
			expect(b.entries.get("auth")).toBe("new")
		}),
	)
})

it("skips localStorage mirroring on a single-engine profile and never blocks clearData during slow reads", () => {
	const f = database()
	const doc = document()
	doc.entries.set("k", "v")
	return Effect.runPromise(
		Effect.gen(function* () {
			const single = profileSiteData(f.db, new Map([["Only", session()]]))
			yield* single.restore
			yield* single.sync("Only", doc.page)
			expect(f.db.read("site:" + site)).toBeUndefined()
			expect(single.storage.service.usage()).toBe(0)

			// Multi-engine slow read does not block clearData, and stale read is discarded.
			const reading = yield* Deferred.make<void>()
			const finish = yield* Deferred.make<void>()
			const slowSession: EngineSession = {
				...session(),
				localStorage: {
					...isolatedStorage,
					read: () =>
						Deferred.succeed(reading, undefined).pipe(
							Effect.andThen(Deferred.await(finish)),
							Effect.as([["stale", "1"]] as const),
						),
				},
			}
			const dual = profileSiteData(
				f.db,
				new Map([
					["Slow", slowSession],
					["Other", session()],
				]),
			)
			yield* dual.restore
			const fiber = yield* Effect.forkChild(dual.sync("Slow", doc.page))
			yield* Deferred.await(reading)
			yield* dual.clearData(site)
			yield* Deferred.succeed(finish, undefined)
			yield* Fiber.join(fiber)
			expect(f.db.read("site:" + site)).toBeUndefined()
		}),
	)
})
