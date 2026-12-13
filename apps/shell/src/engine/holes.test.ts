import { describe, expect, it } from "vitest"
import { holesOf, type Placement } from "./holes.ts"

const placement = (
	x: number,
	y: number,
	width: number,
	height: number,
	overrides: Partial<Placement> = {},
) => ({
	x,
	y,
	width,
	height,
	radius: 0,
	visible: true,
	...overrides,
})

describe("holesOf", () => {
	it("cuts a native surface where the composited views above it are, and leaves composited views whole", () => {
		const peek = placement(100, 80, 600, 400, { radius: 10 })
		expect(
			holesOf([
				{ native: false, placement: placement(0, 0, 1000, 700) },
				{ native: true, placement: undefined },
				{ native: true, placement: undefined },
				{ native: false, placement: peek },
			]),
		).toEqual([[], [[100, 80, 600, 400, 10]], [[100, 80, 600, 400, 10]], []])
	})

	it("ignores composited views below it, hidden or with no size", () => {
		expect(
			holesOf([
				{ native: false, placement: placement(0, 0, 1000, 700) },
				{ native: true, placement: undefined },
				{ native: false, placement: placement(10, 10, 100, 100, { visible: false }) },
				{ native: false, placement: placement(10, 10, 0, 100) },
				{ native: false, placement: undefined },
			]),
		).toEqual([[], [], [], [], []])
	})
})
