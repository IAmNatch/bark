import { expect, it } from "vitest"
import { backdropOf, PRESET_THEMES } from "@bark/protocol"
import { backdropPaint, compileStyles, styleEnvironment, themePaint } from "./Styles.ts"

it("resolves Bark tokens and caches by both native parent and local style", () => {
	const compute = compileStyles(styleEnvironment(null))
	const part = (name: string, style?: string) => {
		const attrs = new Map([["class", name]])
		if (style !== undefined) attrs.set("bark-style", style)
		return { tag: "div", attrs }
	}
	const header = part(
		"mod-heading",
		JSON.stringify({ foreground: "accent", gap: "sm", layout: "row", font: "heading", padding: "xs" }),
	)
	const first = compute(header)
	expect(first.attrs).toMatchObject({
		color: "ink-accent",
		axis: "row",
		gap: "6",
		size: "13",
		weight: "600",
		"padding-left": "4",
	})
	expect(compute(header)).toBe(first)
	expect(compute(header, compute(part("top-bar"))).attrs.color).toBe("bar-accent")
	expect(compute(part("mod-heading", JSON.stringify({ foreground: "text" }))).attrs.color).toBe("ink-text")
	expect(compute(part("mod-heading", "{")).attrs.color).toBeUndefined()
	expect(
		compute(part("mod-heading", JSON.stringify({ foreground: "var(--text)" }))).attrs.color,
	).toBeUndefined()
})

it("paints each onboarding swatch with the same stops as the full theme", () => {
	for (const theme of PRESET_THEMES) {
		for (const scheme of ["Light", "Dark"] as const) {
			const backdrop = backdropOf(theme, scheme)
			const full = themePaint({ backdrop, page: null })
			const preview = backdropPaint(backdrop)
			expect(preview).toEqual({
				fill: full.fill,
				end: full.end,
				scheme: full.scheme,
				middle: full.middle,
			})
		}
	}
})
