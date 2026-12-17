import { describe, expect, it } from "vitest"
import { nativeHostSources } from "./engine.ts"

describe("nativeHostSources", () => {
	it("resolves browser native messaging host folders per OS", () => {
		expect(nativeHostSources("darwin", "/Users/dev", {})).toContain(
			"/Users/dev/Library/Application Support/Google/Chrome/NativeMessagingHosts",
		)
		expect(nativeHostSources("linux", "/home/dev", {})).toContain(
			"/home/dev/.config/google-chrome/NativeMessagingHosts",
		)
		expect(nativeHostSources("linux", "/home/dev", { XDG_CONFIG_HOME: "/xdg" })).toContain(
			"/xdg/chromium/NativeMessagingHosts",
		)
		expect(nativeHostSources("linux", "/home/dev", { XDG_CONFIG_HOME: "relative/path" })).toContain(
			"/home/dev/.config/chromium/NativeMessagingHosts",
		)
		expect(nativeHostSources("win32", "C:\\Users\\dev", {})).toEqual([])
	})
})
