import { Effect, Fiber, Stream } from "effect"
import { describe, expect, it } from "vitest"
import { systemAppearance } from "./Appearance.ts"

/** How many changes a listener that starts now hears before `then` is done, and after it. */
const heard = (appearance: ReturnType<typeof systemAppearance>, count: number, then: () => void) =>
	Effect.gen(function* () {
		const listening = yield* appearance.changes.pipe(
			Stream.take(count),
			Stream.runCount,
			Effect.forkChild,
		)
		yield* Effect.yieldNow
		then()
		return yield* Fiber.join(listening)
	})

describe("systemAppearance", () => {
	it("is Light until the window reports", () => {
		const appearance = systemAppearance()
		expect(appearance.current()).toBe("Light")
		appearance.report("Dark")
		expect(appearance.current()).toBe("Dark")
		appearance.report("Light")
		expect(appearance.current()).toBe("Light")
	})

	it("tells a listener that starts after the first report, which read a guess before it", async () => {
		const appearance = systemAppearance()
		const guess = appearance.current()
		appearance.report("Dark")
		// The report came with nobody listening: the listener hears of it as it starts.
		expect(await Effect.runPromise(heard(appearance, 1, () => {}))).toBe(1)
		expect(guess).toBe("Light")
		expect(appearance.current()).toBe("Dark")
	})

	it("tells a listener of each change, and not of the same appearance again", async () => {
		const appearance = systemAppearance()
		const count = await Effect.runPromise(
			heard(appearance, 2, () => {
				appearance.report("Dark")
				appearance.report("Dark")
				appearance.report("Light")
			}),
		)
		expect(count).toBe(2)
	})

	it("is `known` at the first report", async () => {
		const appearance = systemAppearance()
		const waiting = Effect.runFork(appearance.known)
		await Effect.runPromise(Effect.yieldNow)
		expect(waiting.pollUnsafe()).toBeUndefined()
		appearance.report("Light")
		await Effect.runPromise(Fiber.join(waiting))
		expect(appearance.current()).toBe("Light")
	})
})
