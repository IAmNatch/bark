import { describe, expect, it } from "vitest"
import { applyRows, diffRows } from "./browser-update.ts"

interface Row {
	readonly id: string
	readonly name: string
}
const key = (row: Row) => row.id
const same = (a: Row, b: Row) => a.id === b.id && a.name === b.name
const rows = (...names: ReadonlyArray<string>) => names.map((name) => ({ id: name[0] ?? "", name }))

describe("keyed rows", () => {
	const cases: ReadonlyArray<readonly [string, ReadonlyArray<Row>, ReadonlyArray<Row>]> = [
		["a row changed in place", rows("a1", "b1", "c1"), rows("a1", "b2", "c1")],
		["a row added", rows("a1", "b1"), rows("a1", "x1", "b1")],
		["a row removed", rows("a1", "b1", "c1"), rows("a1", "c1")],
		["rows moved and one changed", rows("a1", "b1", "c1"), rows("c2", "a1", "b1")],
		["everything gone", rows("a1", "b1"), []],
	]
	it.each(cases)("arrive as they left: %s", (_, before, next) => {
		const changes = diffRows(before, next, key, same)
		expect(changes).not.toBe("whole")
		const applied =
			changes === undefined || changes === "whole" ? before : applyRows(before, changes, key)
		expect(applied).toEqual(next)
	})

	it("send only what changed, and no order when nothing moved", () => {
		expect(diffRows(rows("a1", "b1"), rows("a1", "b2"), key, same)).toEqual({ put: rows("b2") })
		expect(diffRows(rows("a1", "b1"), rows("a1", "b1"), key, same)).toBeUndefined()
	})

	it("go whole when a key repeats, and ask for a snapshot when changes do not fit", () => {
		expect(diffRows(rows("a1"), [...rows("a1"), { id: "a", name: "a2" }], key, same)).toBe("whole")
		// A row put that is in neither the list nor an order, and an order naming a row nobody has.
		expect(applyRows(rows("a1"), { put: rows("z1") }, key)).toBeUndefined()
		expect(applyRows(rows("a1"), { put: [], order: ["a", "q"] }, key)).toBeUndefined()
	})
})
