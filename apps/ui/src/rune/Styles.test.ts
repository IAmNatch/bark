import { expect, it } from "vitest"
import { compileStyles, styleEnvironment } from "./Styles.ts"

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
