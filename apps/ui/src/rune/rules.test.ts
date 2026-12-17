import { describe, expect, it } from "vitest"
import { cascade, type Part, rule, selector } from "./rules.ts"

const part = (
	tag: string,
	classes: string,
	attrs: Record<string, string> = {},
	parent?: { tag: string; classes: string },
): Part => ({
	tag,
	has: (name) => classes.split(" ").includes(name),
	attr: (name) => attrs[name],
	inside: (name) => parent?.classes.split(" ").includes(name) === true,
	parentTag: parent?.tag,
})

describe("selector", () => {
	it("matches a tag, classes, missing classes and attributes", () => {
		const test = selector("button.mod-row:not(.open)[disabled]")
		expect(test(part("button", "mod-row", { disabled: "" }))).toBe(true)
		expect(test(part("span", "mod-row", { disabled: "" }))).toBe(false)
		expect(test(part("button", "mod-row open", { disabled: "" }))).toBe(false)
		expect(test(part("button", "mod-row"))).toBe(false)
	})

	it("matches an attribute's value", () => {
		const test = selector("[aria-pressed=true]")
		expect(test(part("button", "", { "aria-pressed": "true" }))).toBe(true)
		expect(test(part("button", "", { "aria-pressed": "false" }))).toBe(false)
	})

	it("matches the parent's tag and classes, and any of a list", () => {
		const test = selector(".address-site:not(.editing) > .address-path, strong > text")
		const site = { tag: "button", classes: "address-site" }
		expect(test(part("span", "address-path", {}, site))).toBe(true)
		expect(
			test(part("span", "address-path", {}, { tag: "button", classes: "address-site editing" })),
		).toBe(false)
		expect(test(part("text", "", {}, { tag: "strong", classes: "" }))).toBe(true)
		expect(test(part("span", "address-path"))).toBe(false)
	})

	it("refuses what it cannot read", () => {
		expect(() => selector("a b")).toThrow()
		expect(() => selector(".a > .b > .c")).toThrow()
		expect(() => selector("[x] > .b")).toThrow()
	})
})

describe("cascade", () => {
	it("applies the rules that match in order, a later one over an earlier", () => {
		const rules = [
			rule<Part, Record<string, string>>(".a", { fill: "one", size: "1" }),
			rule<Part, Record<string, string>>(".b", { fill: "two" }),
			rule<Part, Record<string, string>>(".a", (_, out) => {
				out.size = out.fill + "!"
			}),
			rule<Part, Record<string, string>>(".a", { hidden: "1" }, () => false),
		]
		expect(cascade(rules, part("div", "a b"), {})).toEqual({ fill: "two", size: "two!" })
	})
})
