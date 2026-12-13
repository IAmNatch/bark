import type { SystemMemory } from "@bark/engine/desktop"
import { totalmem } from "node:os"

/** Electron reports KiB. Linux's free count excludes reclaimable cache. On macOS, include the
 * file-backed cache and purgeable pages so a full cache alone doesn't trigger aggressive sleep. */
export const memoryOf = (platform: NodeJS.Platform, info: Electron.SystemMemoryInfo): SystemMemory => {
	const total = info.total * 1024
	if (!Number.isFinite(total) || total <= 0) return { total }
	const available =
		platform === "linux"
			? info.available
			: platform === "darwin"
				? info.free + info.fileBacked + info.purgeable
				: platform === "win32"
					? info.free
					: undefined
	if (available === undefined || !Number.isFinite(available) || available < 0) return { total }
	return { total, available: Math.min(total, available * 1024) }
}

export const systemMemory = (): SystemMemory => {
	try {
		return memoryOf(process.platform, process.getSystemMemoryInfo())
	} catch {
		return { total: totalmem() }
	}
}

/** Each process's working set, which Electron reports in KiB, in bytes by pid; a reading that is not a size is left out. */
export const processMemoryOf = (metrics: ReadonlyArray<Pick<Electron.ProcessMetric, "pid" | "memory">>) =>
	new Map(
		metrics.flatMap(({ pid, memory }) =>
			Number.isFinite(memory.workingSetSize) && memory.workingSetSize >= 0
				? [[pid, memory.workingSetSize * 1024] as const]
				: [],
		),
	)
