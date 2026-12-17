import { Effect, Exit } from "effect"
import { describe, expect, it } from "vitest"
import { evaluatedJson, wake, whenReady } from "./pages.ts"

const json = (value: unknown) => Effect.runSync(Effect.exit(evaluatedJson(value)))

describe("evaluatedJson", () => {
	it("gives a plain value as JSON", () => {
		expect(json({ title: "Bark", tabs: [1, 2] })).toEqual(Exit.succeed('{"title":"Bark","tabs":[1,2]}'))
	})

	it("says undefined for what JSON leaves out", () => {
		expect(json(undefined)).toEqual(Exit.succeed("undefined"))
		expect(json(() => 1)).toEqual(Exit.succeed("undefined"))
	})

	it("fails as a page error for a BigInt or a cycle, without throwing", () => {
		const cycle: Record<string, unknown> = {}
		cycle.self = cycle
		for (const value of [10n, cycle]) {
			const error = Effect.runSync(Effect.flip(evaluatedJson(value)))
			expect(error.reason).toBe("PageError")
			expect(error.message).toContain("cannot be sent as JSON")
		}
	})
})

describe("whenReady", () => {
	it("goes on at once when it is ready already, and waits for nothing", () => {
		const waiters = new Set<() => void>()
		Effect.runSync(whenReady(waiters, () => true))
		expect(waiters.size).toBe(0)
	})

	it("waits until a wake finds it ready, and is gone from the waiters once it is", async () => {
		const waiters = new Set<() => void>()
		let loading = true
		const waiting = Effect.runPromise(whenReady(waiters, () => !loading))
		expect(waiters.size).toBe(1)
		wake(waiters)
		expect(waiters.size).toBe(1)
		loading = false
		wake(waiters)
		await waiting
		expect(waiters.size).toBe(0)
	})

	it("leaves the waiters when it is given up", async () => {
		const waiters = new Set<() => void>()
		const timedOut = await Effect.runPromise(
			whenReady(waiters, () => false).pipe(Effect.timeoutOption("10 millis")),
		)
		expect(timedOut._tag).toBe("None")
		expect(waiters.size).toBe(0)
	})
})
