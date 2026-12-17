import { describe, expect, it } from "vitest"
import { dirname } from "node:path"
import { appDirectoryOf } from "./app-directory.ts"

describe("appDirectoryOf", () => {
	it("is the executable's folder for code compiled into a Bun executable", () => {
		expect(
			appDirectoryOf("/$bunfs/root", "/Applications/Bark.app/Contents/Resources/app/bark-shell"),
		).toBe("/Applications/Bark.app/Contents/Resources/app")
		const windows = String.raw`C:\Program Files\Bark\bark-shell.exe`
		expect(appDirectoryOf(String.raw`B:\~BUN\root`, windows)).toBe(dirname(windows))
	})
	it("is the bundle's own folder for a bundle Bun runs", () => {
		expect(appDirectoryOf("/repo/apps/shell/dist/rune", "/usr/local/bin/bun")).toBe(
			"/repo/apps/shell/dist/rune",
		)
	})
})
