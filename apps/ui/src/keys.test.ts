import { describe, expect, it } from "vitest"
import { displayKeys, isMac, shortcutKeys, shortcutText } from "./keys.ts"

describe("isMac", () => {
	it("uses the desktop's key labels independently of its window controls", () => {
		expect(isMac({ platform: "darwin" })).toBe(true)
		expect(isMac({ platform: "win32" })).toBe(false)
		expect(isMac({ platform: "linux" })).toBe(false)
	})
})

describe("shortcutKeys", () => {
	it("keeps macOS symbols on macOS", () => {
		expect(shortcutKeys("⇧⌘T", true)).toEqual(["⇧", "⌘", "T"])
		expect(shortcutKeys("⌃⌘F", true)).toEqual(["⌃", "⌘", "F"])
	})

	it("maps modifiers and full screen off macOS", () => {
		expect(shortcutKeys("⇧⌘T", false)).toEqual(["Ctrl", "Shift", "T"])
		expect(shortcutKeys("⌥⇧⌘R", false)).toEqual(["Ctrl", "Alt", "Shift", "R"])
		expect(shortcutKeys("⇧⌘⌫", false)).toEqual(["Ctrl", "Shift", "Backspace"])
		expect(shortcutKeys("⌃⌘F", false)).toEqual(["F11"])
		expect(displayKeys(["⌘", "1–8"], false)).toEqual(["Ctrl", "1–8"])
	})
})

describe("shortcutText", () => {
	it("formats inline shortcuts for macOS and non-macOS", () => {
		expect(shortcutText("⌘S", true)).toBe("⌘S")
		expect(shortcutText("⌘S", false)).toBe("Ctrl+S")
		expect(shortcutText("⌘/", false)).toBe("Ctrl+/")
	})
})
