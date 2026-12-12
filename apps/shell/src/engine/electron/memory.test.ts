import { describe, expect, it } from "vitest"
import { memoryOf } from "./memory.ts"

describe("system memory", () => {
	const info = {
		total: 8192,
		free: 128,
		available: 2048,
		fileBacked: 1024,
		purgeable: 256,
		swapTotal: 0,
		swapFree: 0,
	}
	it("counts reclaimable pages where available and converts KiB to bytes", () => {
		expect(memoryOf("linux", info)).toEqual({ total: 8192 * 1024, available: 2048 * 1024 })
		expect(memoryOf("darwin", info).available).toBe((128 + 1024 + 256) * 1024)
		expect(memoryOf("win32", info).available).toBe(128 * 1024)
	})
	it("leaves pressure unknown when there is no useful estimate", () => {
		expect(memoryOf("linux", { ...info, available: NaN })).toEqual({ total: 8192 * 1024 })
		expect(memoryOf("freebsd", info)).toEqual({ total: 8192 * 1024 })
	})
})
