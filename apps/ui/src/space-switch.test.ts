import { describe, expect, it } from "vitest"
import { steppedIndex, type Strip, stripTo, WHEEL_IDLE, wheelStep, type WheelSpaces } from "./space-switch.ts"

/** Feeds `events` of `[lines, at]` in order, and gives the steps they make. */
const run = (events: ReadonlyArray<readonly [number, number]>, from: WheelSpaces = WHEEL_IDLE) => {
	let state = from
	return events.map(([lines, at]) => {
		const next = wheelStep(state, lines, at)
		state = next.state
		return next.step
	})
}

describe("wheel space switch", () => {
	it("does nothing for one line, and switches once past one line of quick notches", () => {
		expect(run([[1, 0]])).toEqual([0])
		expect(run([[2, 0]])).toEqual([1])
		expect(run([[-2, 0]])).toEqual([-1])
		// Two notches 35 ms apart add up; 65 ms apart they never do (Arc's 0.05 s pause).
		expect(
			run([
				[1, 0],
				[1, 35],
			]),
		).toEqual([0, 1])
		expect(
			run([
				[1, 0],
				[1, 65],
				[1, 130],
			]),
		).toEqual([0, 0, 0])
	})

	it("waits out a 0.25 s cooldown after a switch, counting nothing in it", () => {
		const burst = Array.from({ length: 12 }, (_, i) => [1, i * 20] as const)
		// A 0.22 s flick switches once; the events in the cooldown add nothing up for after it.
		expect(run(burst).filter((step) => step !== 0)).toEqual([1])
		expect(
			run([
				[2, 0],
				[2, 250],
				[2, 251],
			]),
		).toEqual([1, 0, 1])
	})

	it("stops at the first and last profile", () => {
		expect(steppedIndex(0, 3, -1)).toBeNull()
		expect(steppedIndex(2, 3, 1)).toBeNull()
		expect(steppedIndex(1, 3, 1)).toBe(2)
		expect(steppedIndex(1, 3, 0)).toBeNull()
	})
})

describe("the strip a switch slides", () => {
	const rest: Strip<string> = { places: new Map([["a", 0]]), position: 0 }
	const seen = ({ places, position }: Strip<string>) => ({ places: Object.fromEntries(places), position })

	it("brings the next profile in beside the last, whatever lies between them", () => {
		expect(seen(stripTo(rest, "a", "z", 1))).toEqual({ places: { a: 0, z: 1 }, position: 1 })
		expect(seen(stripTo(rest, "a", "z", -1))).toEqual({ places: { a: 0, z: -1 }, position: -1 })
	})

	it("carries on from where it is, and goes back to a profile still on it", () => {
		const on = stripTo(stripTo(rest, "a", "b", 1), "b", "c", 1)
		expect(seen(on)).toEqual({ places: { a: 0, b: 1, c: 2 }, position: 2 })
		expect(seen(stripTo(on, "c", "a", -1))).toEqual({ places: { a: 0, b: 1, c: 2 }, position: 0 })
	})

	it("gives the place it goes to to one profile, and lets go of those out of sight", () => {
		// Past b to c, then back to b, which comes in where a was.
		const back = stripTo(stripTo(rest, "a", "c", 1), "c", "b", -1)
		expect(seen(back)).toEqual({ places: { c: 1, b: 0 }, position: 0 })
		let strip = rest
		for (const [from, to] of ["ab", "bc", "cd", "de"]) strip = stripTo(strip, from!, to!, 1)
		expect(seen(strip)).toEqual({ places: { c: 2, d: 3, e: 4 }, position: 4 })
	})
})
