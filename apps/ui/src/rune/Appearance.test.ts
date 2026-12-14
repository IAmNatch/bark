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
	it("is Light until the window reports, and takes only its own lines", () => {
		const appearance = systemAppearance()
		expect(appearance.current()).toBe("Light")
		expect(appearance.report("appearance Sepia")).toBe(false)
		expect(appearance.report("motion reduce")).toBe(false)
		expect(appearance.report("appearance Dark")).toBe(true)
		expect(appearance.current()).toBe("Dark")
		expect(appearance.report("appearance Light")).toBe(true)
		expect(appearance.current()).toBe("Light")
	})

	it("tells a listener that starts after the first report, which read a guess before it", async () => {
		const appearance = systemAppearance()
		const guess = appearance.current()
		appearance.report("appearance Dark")
		// The report came with nobody listening: the listener hears of it as it starts.
		expect(await Effect.runPromise(heard(appearance, 1, () => {}))).toBe(1)
		expect(guess).toBe("Light")
		expect(appearance.current()).toBe("Dark")
	})

	it("tells a listener of each change, and not of the same appearance again", async () => {
		const appearance = systemAppearance()
		const count = await Effect.runPromise(
			heard(appearance, 2, () => {
				appearance.report("appearance Dark")
				appearance.report("appearance Dark")
				appearance.report("appearance Light")
			}),
		)
		expect(count).toBe(2)
	})

	it("settles `known` at the first report", async () => {
		const appearance = systemAppearance()
		let known = false
		void appearance.known.then(() => (known = true))
		appearance.report("motion reduce")
		await Promise.resolve()
		expect(known).toBe(false)
		appearance.report("appearance Dark")
		await Promise.resolve()
		expect(known).toBe(true)
		expect(appearance.current()).toBe("Dark")
	})
})
