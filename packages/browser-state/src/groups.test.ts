import { GroupId, type TabGroup, TabId } from "@bark/protocol"
import { describe, expect, it } from "vitest"
import {
	groupOf,
	joined,
	shownGroups,
	toggledCollapsed,
	ungrouped,
	withoutClosed,
	withoutGroup,
	withRestored,
} from "./groups.ts"

const t = (id: string) => TabId.make(id)
const group = (id: string, tabs: ReadonlyArray<string>): TabGroup => ({
	id: GroupId.make(id),
	name: id,
	color: "Blue",
	collapsed: false,
	tabs: tabs.map(t),
})
const tabsOf = (groups: ReadonlyArray<TabGroup>) => groups.map((each) => [each.id, each.tabs])

describe("groups", () => {
	it("moves joining tabs out of any other group into the end of theirs", () => {
		const groups = [group("a", ["1", "2"]), group("b", ["3"])]
		expect(tabsOf(joined(groups, GroupId.make("b"), [t("2")]))).toEqual([
			["a", ["1"]],
			["b", ["3", "2"]],
		])
	})

	it("keeps a group its tabs left, but drops one its last tab closed in", () => {
		const groups = [group("a", ["1"]), group("b", ["2", "3"])]
		expect(tabsOf(ungrouped(groups, [t("1")]))).toEqual([
			["a", []],
			["b", ["2", "3"]],
		])
		expect(tabsOf(withoutClosed(groups, t("1")))).toEqual([["b", ["2", "3"]]])
		expect(withoutClosed(groups, t("9"))).toBe(groups)
	})

	it("finds, collapses and removes a group", () => {
		const groups = [group("a", ["1"]), group("b", ["2"])]
		expect(groupOf(groups, t("2"))?.id).toBe("b")
		expect(toggledCollapsed(groups, GroupId.make("a"))[0]?.collapsed).toBe(true)
		expect(tabsOf(withoutGroup(groups, GroupId.make("a")))).toEqual([["b", ["2"]]])
	})

	it("makes a saved group again from its first restored tab, and adds the rest", () => {
		const saved = { id: GroupId.make("g"), name: "g", color: "Red" as const, collapsed: true }
		const once = withRestored([], saved, t("1"))
		expect(tabsOf(withRestored(once, saved, t("2")))).toEqual([["g", ["1", "2"]]])
	})

	it("shows each group's open tabs in its profile's order, and no empty group", () => {
		const order = [{ id: t("3") }, { id: t("1") }, { id: t("2") }]
		const open = new Set(["1", "3"])
		const orderOf = (tab: TabId) => (open.has(tab) ? order : undefined)
		expect(tabsOf(shownGroups([group("a", ["1", "2", "3"]), group("b", ["2"])], orderOf))).toEqual([
			["a", ["3", "1"]],
		])
	})

	it("shows the groups of two profiles each in its own profile's order", () => {
		const orders = [
			[{ id: t("2") }, { id: t("1") }],
			[{ id: t("4") }, { id: t("3") }],
		]
		const orderOf = (tab: TabId) => orders.find((order) => order.some(({ id }) => id === tab))
		expect(tabsOf(shownGroups([group("a", ["1", "2"]), group("b", ["3", "4"])], orderOf))).toEqual([
			["a", ["2", "1"]],
			["b", ["4", "3"]],
		])
	})
})
