import { describe, expect, it } from "vitest"
import { withEditedBackdrop } from "./color.ts"
import {
	MAX_SHADER_LENGTH,
	SHADER_STARTERS,
	shaderProblemText,
	shaderSliders,
	withShaderSlider,
} from "./shader.ts"
import { type Backdrop, backdropOf, DEFAULT_THEME, textureOf, withShader, withTexture } from "./theme.ts"

const SOURCE = `const FOLD_DEPTH = 1.5; // 0.5..5 how deep
const N: f32 = -2; // -3..3
const PLAIN = 4.;
const BACKWARDS = 1; // 3..1
fn shade(p: vec2f, t: f32, aspect: f32) -> vec2f { return p * FOLD_DEPTH; }`

describe("shaderSliders", () => {
	it("finds the numbers a shader gives a range", () => {
		expect(shaderSliders(SOURCE)).toEqual([
			{ name: "FOLD_DEPTH", label: "Fold depth", value: 1.5, min: 0.5, max: 5 },
			{ name: "N", label: "N", value: -2, min: -3, max: 3 },
		])
	})

	it("reads a line only where the native side does", () => {
		const names = (line: string) => shaderSliders(line).map((slider) => slider.name)
		expect(names("const\tA = 2.; // .5..3")).toEqual(["A"])
		expect(names("const A = 2.; // 0..3 wide\r\n")).toEqual(["A"])
		for (const line of ["const A = 2.; // 1...5", "const A = 2.; // 0..5.", "constA = 2.; // 0..3"])
			expect(names(line)).toEqual([])
	})

	it("moves one within its range and leaves the rest of the source alone", () => {
		expect(withShaderSlider(SOURCE, "FOLD_DEPTH", 2.3456)).toBe(SOURCE.replace("= 1.5;", "= 2.35;"))
		expect(withShaderSlider(SOURCE, "N", 40)).toBe(SOURCE.replace("= -2;", "= 3;"))
		expect(withShaderSlider(SOURCE, "PLAIN", 1)).toBe(SOURCE)
	})

	it("gives every starter sliders, set within what they say, and room to grow", () => {
		for (const { name, shader } of SHADER_STARTERS) {
			const sliders = shaderSliders(shader)
			expect(sliders.length, name).toBeGreaterThan(1)
			for (const { value, min, max } of sliders) {
				expect(value).toBeGreaterThanOrEqual(min)
				expect(value).toBeLessThanOrEqual(max)
			}
			expect(shader.length, name).toBeLessThan(MAX_SHADER_LENGTH / 2)
		}
	})
})

it("says a problem by its line, where it has one", () => {
	expect(shaderProblemText({ line: 3, message: "no `x`" })).toBe("Line 3: no `x`")
	expect(shaderProblemText({ line: null, message: "too long" })).toBe("too long")
})

describe("a backdrop with a shader", () => {
	const light = backdropOf(DEFAULT_THEME, "Light")
	const dark = backdropOf(DEFAULT_THEME, "Dark")

	it("keeps the shader while it shows another texture", () => {
		const silk = withTexture(withShader(light, SOURCE), "Silk")
		expect([textureOf(silk), silk.shader]).toEqual(["Silk", SOURCE])
	})

	it("goes on an Auto theme's both versions, each in its own colours", () => {
		const edited = withEditedBackdrop(DEFAULT_THEME, withShader(light, SOURCE))
		const other: Backdrop = backdropOf(edited, "Dark")
		expect(other).toMatchObject({ texture: "Custom", shader: SOURCE, colors: dark.colors })
	})
})
