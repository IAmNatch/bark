import { describe, expect, it } from "vitest"
import { desktopMemorySampler, parseMeminfo, parseStatm } from "./memory.ts"

describe("desktop memory sampling", () => {
	it("parses Linux /proc/meminfo and /proc/<pid>/statm", () => {
		expect(
			parseMeminfo(
				"MemTotal:       16384000 kB\nMemFree:         1000000 kB\nMemAvailable:    8192000 kB\n",
			),
		).toEqual({
			total: 16384000 * 1024,
			available: 8192000 * 1024,
		})
		expect(parseMeminfo("MemTotal: 1024 kB\n")).toEqual({ total: 1024 * 1024 })
		expect(parseMeminfo("nothing")).toBeUndefined()
		expect(parseStatm("1000 250 100 1 0 50 0", 4096)).toBe(250 * 4096)
		expect(parseStatm("")).toBeUndefined()
	})

	it("samples system memory in-process and throttles repeated calls", () => {
		let now = 0
		const sampler = desktopMemorySampler("win32", () => now)
		const first = sampler.memory()
		expect(first?.total).toBeGreaterThan(0)
		expect(first?.available).toBeGreaterThanOrEqual(0)
		now = 5_000
		expect(sampler.memory()).toBe(first)
		now = 15_000
		expect(sampler.memory()?.total).toBeGreaterThan(0)
	})
})
