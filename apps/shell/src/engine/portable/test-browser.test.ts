import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect, FileSystem } from "effect"
import { join } from "node:path"
import { expect, it } from "vitest"
import { Storage } from "../../storage.ts"
import { volatileProfiles } from "./test-browser.ts"

it("isolates profile saves per browser and leaves seeded files intact", () =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const root = yield* fs.makeTempDirectoryScoped()
		const file = join(root, "intro.json")
		yield* fs.writeFileString(file, "seed")
		const session = Effect.gen(function* () {
			const store = yield* Storage
			expect(yield* store.load(file, () => "Whole")).toBe("seed")
			expect(yield* store.save(file, "edited")).toBe(true)
			expect(yield* store.read(file)).toBe("edited")
			expect(store.saveNow(file, "last")).toBe(true)
			expect(yield* store.load(file, () => "Whole")).toBe("last")
		}).pipe(Effect.provide(volatileProfiles))
		yield* session
		yield* session
		expect(yield* fs.readFileString(file)).toBe("seed")
	}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise))

it("forgets deleted profile documents and refuses saves under a sealed directory", () =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const root = yield* fs.makeTempDirectoryScoped()
		const store = yield* Storage
		const dir = join(root, "profile")
		const tab = join(dir, "tabs.json")
		const history = join(dir, "history.json")
		yield* store.save(tab, "tabs")
		yield* store.save(history, "history")
		yield* store.remove(tab)
		expect(yield* store.read(tab)).toBeUndefined()
		expect(yield* store.read(history)).toBe("history")
		yield* store.removeDirectory(dir)
		expect(yield* store.read(history)).toBeUndefined()
		store.seal(dir)
		expect(yield* store.save(tab, "tabs")).toBe(false)
		expect(store.saveNow(history, "history")).toBe(false)
	}).pipe(Effect.scoped, Effect.provide([volatileProfiles, NodeServices.layer]), Effect.runPromise))
