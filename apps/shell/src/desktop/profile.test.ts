import { expect, it } from "vitest"
import { desktopProfile } from "./profile.ts"

it("uses the roaming profile on Windows", () => {
	expect(desktopProfile("win32", "C:\\Users\\A", { APPDATA: "D:\\Roaming" })).toBe("D:\\Roaming\\Bark Rune")
	expect(desktopProfile("win32", "C:\\Users\\A", {})).toBe("C:\\Users\\A\\AppData\\Roaming\\Bark Rune")
})
it("only accepts absolute XDG config directories", () => {
	expect(desktopProfile("linux", "/home/a", { XDG_CONFIG_HOME: "/mnt/config" })).toBe(
		"/mnt/config/Bark Rune",
	)
	expect(desktopProfile("linux", "/home/a", { XDG_CONFIG_HOME: "." })).toBe("/home/a/.config/Bark Rune")
})
