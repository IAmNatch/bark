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

it("keeps the address foreground on the page palette and the empty start actions in one row", () => {
	const compute = compileStyles(styleEnvironment(null))
	const part = (name: string, tag = "div") => ({ tag, attrs: new Map([["class", name]]) })
	const app = compute(part("app"))
	const bar = compute(part("top-bar"), app)
	expect(compute(part("address-text"), bar).attrs.color).toBe("bar-text")
	expect(compute(part("tab-title"), app).attrs.color).toBe("ink-text")
	const empty = compute(part("empty-page"), app)
	const start = compute(part("empty-start"), empty)
	expect(empty.attrs.fill).toBe("surface")
	expect(start.attrs).toMatchObject({ width: "100%", maxWidth: "420" })
	expect(compute(part("mark"), start).attrs).toMatchObject({ width: "44", color: "ink-accent" })
	expect(compute(part("empty-search"), start).attrs).toMatchObject({
		axis: "row",
		width: "100%",
		height: "44",
	})
	expect(compute(part("empty-search-keys"), start).attrs.axis).toBe("row")
})

it("wraps native error copy and fills the pane with the sleeping tab snapshot and progress line", () => {
	const compute = compileStyles(styleEnvironment(null))
	const part = (name: string, tag = "div") => ({ tag, attrs: new Map([["class", name]]) })
	const detail = compute(part("page-problem-detail"))
	expect(compute(part("", "text"), detail).attrs).toMatchObject({ wrap: "1", centerText: "1" })
	expect(compute(part("page-waking-snapshot", "img")).attrs).toMatchObject({
		absolute: "1",
		width: "100%",
		height: "100%",
	})
	expect(compute(part("page-waking-line")).attrs).toMatchObject({
		absolute: "1",
		width: "100%",
		height: "3",
		waiting: "1",
	})
})

it("keeps open overlay layers transparent and native drop targets reachable", () => {
	const compute = compileStyles(styleEnvironment(null))
	const attrs = (name: string, tag = "div") => compute({ tag, attrs: new Map([["class", name]]) }).attrs
	expect(attrs("split-drop open").fill).toBeUndefined()
	expect(attrs("palette-layer open").fill).toBeUndefined()
	expect(attrs("bucket open", "button").fill).toBe("ink-hover")
	expect(attrs("favorites-zone empty")).toMatchObject({ height: "48", align: "center" })
	expect(attrs("favorites-zone")).toMatchObject({ scroll: "1", maxHeight: "164" })
	expect(attrs("pinned-zone empty")).toMatchObject({ height: "36", align: "center" })
	expect(attrs("profile-viewport").clip).toBe("1")
	expect(attrs("window-button close", "button")).toMatchObject({
		width: "14",
		height: "14",
		radius: "7",
		fill: "#ff5f57",
	})
})
