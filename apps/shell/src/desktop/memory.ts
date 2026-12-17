import type { SystemMemory } from "@bark/engine/desktop"
import { readdirSync, readFileSync } from "node:fs"
import { freemem, totalmem } from "node:os"

/** Parses Linux `/proc/meminfo` text into total and available bytes. */
export const parseMeminfo = (text: string): SystemMemory | undefined => {
	let total: number | undefined
	let available: number | undefined
	for (const line of text.split("\n")) {
		if (line.startsWith("MemTotal:")) {
			const kb = Number.parseInt(line.slice(9).trim(), 10)
			if (Number.isFinite(kb) && kb > 0) total = kb * 1024
		} else if (line.startsWith("MemAvailable:")) {
			const kb = Number.parseInt(line.slice(13).trim(), 10)
			if (Number.isFinite(kb) && kb >= 0) available = kb * 1024
		}
		if (total !== undefined && available !== undefined) break
	}
	if (total === undefined) return undefined
	return available === undefined ? { total } : { total, available }
}

/** Parses resident pages (second field) of Linux `/proc/<pid>/statm` into bytes. */
export const parseStatm = (text: string, pageSize = 4096): number | undefined => {
	const resident = Number.parseInt(text.trim().split(/\s+/)[1] ?? "", 10)
	return Number.isFinite(resident) && resident >= 0 ? resident * pageSize : undefined
}

const SAMPLE_MS = 10_000

/**
 * In-process memory sampler for Windows and Linux so Memory Saver never spawns a
 * PowerShell or Python subprocess every 10 seconds.
 */
export const desktopMemorySampler = (platform: "linux" | "win32", now: () => number = Date.now) => {
	let system: SystemMemory | undefined
	let processes: ReadonlyMap<number, number> = new Map()
	let sampledAt = Number.NEGATIVE_INFINITY
	const refresh = () => {
		if (now() - sampledAt < SAMPLE_MS) return
		sampledAt = now()
		if (platform === "linux") {
			try {
				system = parseMeminfo(readFileSync("/proc/meminfo", "utf8")) ?? {
					total: totalmem(),
					available: freemem(),
				}
			} catch {
				system = { total: totalmem(), available: freemem() }
			}
			const next = new Map<number, number>()
			try {
				for (const entry of readdirSync("/proc")) {
					if (!/^\d+$/.test(entry)) continue
					try {
						const bytes = parseStatm(readFileSync(`/proc/${entry}/statm`, "utf8"))
						if (bytes !== undefined) next.set(Number(entry), bytes)
					} catch {
						// Process exited or belongs to another user.
					}
				}
			} catch {
				// `/proc` unavailable.
			}
			processes = next
			return
		}
		system = { total: totalmem(), available: freemem() }
	}
	return {
		memory: () => {
			refresh()
			return system
		},
		processMemory: () => {
			refresh()
			return processes
		},
	}
}
