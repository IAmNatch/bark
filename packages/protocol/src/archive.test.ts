import { describe, expect, it } from "vitest"
import {
	ARCHIVE_AFTER,
	archiveAfterLabel,
	archiveAfterMs,
	LITTLE_ARC_ARCHIVE_AFTER,
	littleArcArchiveAfterLabel,
	littleArcExpired,
} from "./archive.ts"

const HOUR = 60 * 60 * 1000
const opened = Date.UTC(2026, 11, 16, 9)

describe("archiveAfter", () => {
	it("offers 12 hours, 24 hours, 7 days, 30 days and Never", () => {
		expect(ARCHIVE_AFTER.map(archiveAfterLabel)).toEqual([
			"12 hours",
			"24 hours",
			"7 days",
			"30 days",
			"Never",
		])
	})

	it("returns milliseconds for each duration and null for Never", () => {
		expect(archiveAfterMs("12Hours")).toBe(12 * HOUR)
		expect(archiveAfterMs("24Hours")).toBe(24 * HOUR)
		expect(archiveAfterMs("7Days")).toBe(7 * 24 * HOUR)
		expect(archiveAfterMs("30Days")).toBe(30 * 24 * HOUR)
		expect(archiveAfterMs("Never")).toBeNull()
	})
})

describe("littleArcExpired", () => {
	it("archives a Little Arc left alone for as long as the setting says", () => {
		const alone = { lastUsed: opened, focused: false }
		expect(littleArcExpired(alone, "6Hours", opened + 6 * HOUR - 1)).toBe(false)
		expect(littleArcExpired(alone, "6Hours", opened + 6 * HOUR)).toBe(true)
		expect(littleArcExpired(alone, "1Hour", opened + HOUR)).toBe(true)
		expect(littleArcExpired(alone, "12Hours", opened + 11 * HOUR)).toBe(false)
	})

	it("keeps the Little Arc with the keyboard, however long it has been", () => {
		expect(littleArcExpired({ lastUsed: opened, focused: true }, "1Hour", opened + 48 * HOUR)).toBe(false)
	})

	it("offers 1, 6 and 12 hours, as Arc does", () => {
		expect(LITTLE_ARC_ARCHIVE_AFTER.map(littleArcArchiveAfterLabel)).toEqual([
			"1 hour",
			"6 hours",
			"12 hours",
		])
	})
})
