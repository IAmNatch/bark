import { hexOf, hslOfHex } from "@bark/protocol"
import { describe, expect, it } from "vitest"
import {
	averageColor,
	colorAtPad,
	hapticOf,
	iconTone,
	movedColors,
	nearestHandle,
	nextColor,
	padPointOf,
	shuffledColors,
} from "./theme.ts"

describe("colour helpers", () => {
	it("averages colours and steps round the wheel", () => {
		expect(averageColor(["#000000", "#ffffff"])).toBe("#808080")
		expect(nextColor("#ff0000")).toBe("#ffaa00")
	})
})

describe("the colour pad", () => {
	it("puts red at the top edge, grey in the middle and cyan at the bottom", () => {
		expect(padPointOf("#ff0000")).toEqual({ x: 0.5, y: 0 })
		expect(padPointOf("#808080")).toEqual({ x: 0.5, y: 0.5 })
		const cyan = padPointOf("#00ffff")
		expect(cyan.x).toBeCloseTo(0.5)
		expect(cyan.y).toBeCloseTo(1)
	})

	it("gives back the colour a point shows, at the lightness asked for", () => {
		expect(colorAtPad(padPointOf("#ff0000"), 0.5)).toBe("#ff0000")
		expect(colorAtPad({ x: 0.5, y: 0.5 }, 0.2)).toBe("#333333")
	})

	it("moves the handle nearest the press", () => {
		expect(nearestHandle(["#ff0000", "#00ffff"], { x: 0.5, y: 0.9 })).toBe(1)
		expect(nearestHandle(["#ff0000", "#00ffff"], { x: 0.4, y: 0.1 })).toBe(0)
	})
})

describe("hapticOf", () => {
	it("stays still within a step", () => {
		expect(hapticOf(0.5, 0.52)).toBeNull()
	})

	it("taps a step when a slide passes one", () => {
		expect(hapticOf(0.5, 0.56)).toBe("LevelChange")
	})

	it("taps firmly at either end", () => {
		expect(hapticOf(0.1, 0)).toBe("Alignment")
		expect(hapticOf(0.9, 1)).toBe("Alignment")
	})
})

describe("movedColors", () => {
	const colors = ["#e0b8b8", "#b8e0b8"] as const

	it("takes the others round the wheel with the first", () => {
		const [first, second] = colors.map(hslOfHex)
		const moved = movedColors(colors, 0, padPointOf("#b8b8e0"), "Light").map(hslOfHex)
		const turn = (moved[0]?.h ?? 0) - (first?.h ?? 0)
		expect(moved[1]?.h).toBeCloseTo(((second?.h ?? 0) + turn + 360) % 360, 0)
	})

	it("moves any other colour alone", () => {
		const moved = movedColors(colors, 1, padPointOf("#b8b8e0"), "Light")
		expect(moved[0]).toBe(colors[0])
	})

	it("keeps a dark theme's colours deep", () => {
		const moved = movedColors(["#f0f0f0"], 0, { x: 1, y: 0.5 }, "Dark")
		expect(hslOfHex(moved[0] ?? "#000000").l).toBeLessThanOrEqual(0.35)
	})
})

describe("shuffledColors", () => {
	it("makes pale colours for a light theme and deep ones for a dark one", () => {
		const roll = { hue: 0.3, spread: 0.5, saturation: 0.5 }
		for (const color of shuffledColors(3, "Light", roll)) expect(hslOfHex(color).l).toBeGreaterThan(0.7)
		for (const color of shuffledColors(3, "Dark", roll)) expect(hslOfHex(color).l).toBeLessThan(0.35)
		expect(shuffledColors(2, "Light", roll)).toHaveLength(2)
	})
})

describe("iconTone", () => {
	it("marks monochrome white and black icons, and leaves vivid and mid-tone ones alone", () => {
		expect(iconTone(hexOf({ r: 255, g: 255, b: 255 }))).toBe("Light")
		expect(iconTone(hexOf({ r: 36, g: 41, b: 46 }))).toBe("Dark")
		expect(iconTone(hexOf({ r: 128, g: 128, b: 128 }))).toBeNull()
		expect(iconTone(hexOf({ r: 29, g: 155, b: 240 }))).toBeNull()
		expect(iconTone(null)).toBeNull()
	})
})
