import type { SystemMemory } from "@bark/engine/desktop"
import type { TabId } from "@bark/protocol"

const MINUTE = 60_000
const GIB = 1024 ** 3

/** Live pages share one budget across profiles. Frozen pages still own their renderers. */
export interface LifecycleTab {
	readonly id: TabId
	readonly state: "Active" | "Background" | "Frozen" | "Sleeping"
	readonly lastShown: number
	readonly busy: boolean
	readonly canFreeze: boolean
}

/**
 * Default to a mid-sized machine if the host has no reading. Capacity sets the usual working set,
 * while low headroom shortens the grace period and raises the limit on work in one pass. Cap the
 * pressure thresholds in bytes so a large machine with several GiB available is left alone.
 */
export const lifecyclePolicy = (memory?: SystemMemory) => {
	const sample = memory && Number.isFinite(memory.total) && memory.total > 0 ? memory : undefined
	const total = sample?.total ?? 8 * GIB
	const available = sample?.available
	const headroom = available !== undefined && available >= 0 ? available : Infinity
	const budget = Math.min(48, Math.max(6, Math.round((1.5 * total) / GIB)))
	if (headroom <= Math.min(GIB, total * 0.05))
		return { budget: Math.max(2, Math.floor(budget / 4)), grace: MINUTE, idle: 5 * MINUTE, limit: 6 }
	if (headroom <= Math.min(2 * GIB, total * 0.12))
		return { budget: Math.floor(budget / 2), grace: 2 * MINUTE, idle: 20 * MINUTE, limit: 4 }
	const idle = total <= 4 * GIB ? 30 : total >= 16 * GIB ? 120 : 60
	return { budget, grace: 5 * MINUTE, idle: idle * MINUTE, limit: 2 }
}

/**
 * Sleep the least recently shown pages first, down to budget or past their idle deadline. A page
 * inside the budget can freeze sooner on hosts that support it. Resuming protected pages is urgent
 * and never consumes the pass's reclamation allowance.
 */
export const planTabLifecycle = (tabs: ReadonlyArray<LifecycleTab>, now: number, memory?: SystemMemory) => {
	const { budget, grace, idle, limit } = lifecyclePolicy(memory)
	const sleep: Array<TabId> = []
	const freeze: Array<TabId> = []
	const resume: Array<TabId> = []
	const eligible: Array<LifecycleTab> = []
	let live = 0
	for (const tab of tabs) {
		if (tab.state === "Sleeping") continue
		live++
		if (tab.state === "Active") continue
		if (tab.busy) {
			if (tab.state === "Frozen") resume.push(tab.id)
		} else if (now - tab.lastShown >= grace) eligible.push(tab)
	}
	for (const tab of eligible.sort((a, b) => a.lastShown - b.lastShown)) {
		if (sleep.length + freeze.length >= limit) break
		if (live - sleep.length > budget || now - tab.lastShown >= idle) sleep.push(tab.id)
		else if (tab.state === "Background" && tab.canFreeze) freeze.push(tab.id)
	}
	return { sleep, freeze, resume }
}
