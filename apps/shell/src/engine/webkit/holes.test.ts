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
	it("cuts a WKWebView where the Chromium views above it are, and leaves Chromium views whole", () => {
		const peek = placement(100, 80, 600, 400, { radius: 10 })
		expect(
			holesOf([
				{ id: 1, placement: placement(0, 0, 1000, 700) },
				{ id: -2, placement: undefined },
				{ id: -3, placement: undefined },
				{ id: 4, placement: peek },
			]),
		).toEqual([[], [[100, 80, 600, 400, 10]], [[100, 80, 600, 400, 10]], []])
	})

	it("ignores Chromium views below it, hidden or with no size", () => {
		expect(
			holesOf([
				{ id: 1, placement: placement(0, 0, 1000, 700) },
				{ id: -2, placement: undefined },
				{ id: 3, placement: placement(10, 10, 100, 100, { visible: false }) },
				{ id: 4, placement: placement(10, 10, 0, 100) },
				{ id: 5, placement: undefined },
			]),
		).toEqual([[], [], [], [], []])
	})
})
