import { TabId } from "@bark/protocol"
import { describe, expect, it } from "vitest"
import { type LifecycleTab, lifecyclePolicy, planTabLifecycle, sleepOrder } from "./tab-lifecycle.ts"

const minute = 60_000
const now = 300 * minute
const gib = 1024 ** 3
const small = { total: 4 * gib }
const large = { total: 32 * gib }
const tight = { total: 8 * gib, available: 0.75 * gib }
const critical = { total: 8 * gib, available: 0.25 * gib }
const tab = (id: string, minutes: number, overrides?: Partial<LifecycleTab>): LifecycleTab => ({
	id: TabId.make(id),
	state: "Background",
	lastShown: now - minutes * minute,
	busy: false,
	canFreeze: false,
	...overrides,
})

describe("tab lifecycle", () => {
	it("retains a larger working set for longer with more physical memory", () => {
		const tabs = Array.from({ length: 8 }, (_, i) => tab(String(i), 8))
		expect(planTabLifecycle(tabs, now, small).sleep).toEqual(["0", "1"])
		expect(planTabLifecycle(tabs, now, large).sleep).toEqual([])
		const idle = [tab("older", 60)]
		expect(planTabLifecycle(idle, now, small).sleep).toEqual(["older"])
		expect(planTabLifecycle(idle, now, large).sleep).toEqual([])
		expect(planTabLifecycle(idle, now).sleep).toEqual(["older"])
	})

	it("uses available memory to reduce the live budget, always leaving a grace period", () => {
		const tabs = Array.from({ length: 8 }, (_, i) => tab(String(i), 2))
		expect(planTabLifecycle(tabs, now, { total: tight.total }).sleep).toEqual([])
		expect(planTabLifecycle(tabs, now, tight).sleep).toEqual(["0", "1"])
		expect(planTabLifecycle(tabs, now, critical).sleep).toEqual(["0", "1", "2", "3", "4"])
		expect(planTabLifecycle(tabs, now - minute - 1, critical).sleep).toEqual([])
		expect(planTabLifecycle(tabs, now - minute, critical).sleep).toHaveLength(5)
	})

	it("does not mistake missing readings or several available GiB for pressure", () => {
		expect(lifecyclePolicy({ total: 0, available: 0 })).toEqual(lifecyclePolicy())
		expect(lifecyclePolicy({ ...large, available: 3 * gib })).toEqual(lifecyclePolicy(large))
		expect(lifecyclePolicy({ ...small, available: -1 })).toEqual(lifecyclePolicy(small))
		expect(lifecyclePolicy({ ...small, available: NaN })).toEqual(lifecyclePolicy(small))
	})

	it("counts protected and frozen pages, excludes sleepers and stops at budget", () => {
		const tabs = [
			tab("active", 200, { state: "Active" }),
			tab("busy", 200, { busy: true }),
			tab("cold", 2, { state: "Frozen" }),
			tab("warm", 1),
			tab("gone", 200, { state: "Sleeping" }),
		]
		expect(planTabLifecycle(tabs, now, critical)).toEqual({ sleep: ["cold"], freeze: [], resume: [] })
	})

	it("limits each pass in oldest-first order, breaking ties in input order", () => {
		const tabs = [tab("first", 80), tab("older", 90), tab("last", 80), tab("oldest", 120)]
		expect(planTabLifecycle(tabs, now).sleep).toEqual(["oldest", "older"])
		expect(planTabLifecycle(tabs, now, tight).sleep).toEqual(["oldest", "older", "first", "last"])
		expect(tabs.map((item) => item.id)).toEqual(["first", "older", "last", "oldest"])
		const many = Array.from({ length: 50 }, (_, i) => tab(String(i), 30))
		expect(planTabLifecycle(many, now, critical).sleep).toHaveLength(6)
	})

	it("freezes only supported idle backgrounds and resumes busy pages even after hitting the limit", () => {
		const tabs = [
			tab("discard", 100, { state: "Frozen" }),
			tab("unsupported", 30),
			tab("already", 20, { state: "Frozen", canFreeze: true }),
			tab("freeze", 10, { canFreeze: true }),
			tab("next", 6, { canFreeze: true }),
			tab("recent", 1, { canFreeze: true }),
			tab("resume", 150, { state: "Frozen", busy: true, canFreeze: true }),
		]
		expect(planTabLifecycle(tabs, now)).toEqual({
			sleep: ["discard"],
			freeze: ["freeze"],
			resume: ["resume"],
		})
		expect(planTabLifecycle(tabs.slice(4), now).freeze).toEqual(["next"])
	})

	it("sleeps nothing with Memory Saver off until memory runs low", () => {
		const tabs = Array.from({ length: 60 }, (_, i) => tab(String(i), 600))
		expect(planTabLifecycle(tabs, now, large, "Off").sleep).toEqual([])
		expect(planTabLifecycle(tabs, now, small, "Off").sleep).toEqual([])
		expect(planTabLifecycle(tabs, now, critical, "Off").sleep).toHaveLength(6)
	})

	it("keeps half as many pages for half an hour with Memory Saver at its maximum", () => {
		expect(lifecyclePolicy(large, "Maximum")).toMatchObject({ budget: 24, idle: 30 * minute })
		expect(lifecyclePolicy(small, "Maximum")).toMatchObject({ budget: 4 })
		const idle = [tab("seen", 31)]
		expect(planTabLifecycle(idle, now, large, "Balanced").sleep).toEqual([])
		expect(planTabLifecycle(idle, now, large, "Maximum").sleep).toEqual(["seen"])
		expect(lifecyclePolicy(critical, "Maximum")).toEqual(lifecyclePolicy(critical, "Off"))
	})

	it("sleeps a heavy page seen a while ago before a light one seen a little earlier", () => {
		const mib = 1024 ** 2
		const tabs = [
			tab("light-old", 40, { memory: 20 * mib }),
			tab("heavy", 30, { memory: 400 * mib }),
			tab("mid", 20, { memory: 100 * mib }),
		]
		expect(sleepOrder(tabs).map((each) => each.id)).toEqual(["heavy", "light-old", "mid"])
		const over = [
			...tabs,
			...Array.from({ length: 6 }, (_, i) => tab(`active${i}`, 0, { state: "Active" })),
		]
		expect(planTabLifecycle(over, now, small).sleep).toEqual(["heavy", "light-old"])
	})

	it("takes a page it cannot measure to hold what Chrome assumes", () => {
		const mib = 1024 ** 2
		const tabs = [
			tab("unknown", 30),
			tab("small", 30, { memory: 10 * mib }),
			tab("big", 30, { memory: 200 * mib }),
		]
		expect(sleepOrder(tabs).map((each) => each.id)).toEqual(["big", "unknown", "small"])
	})
})
