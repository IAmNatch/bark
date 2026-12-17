import { appDirectory } from "../app-directory.ts"
import { join } from "node:path"

export interface DesktopHost {
	readonly platform: "win32" | "linux"
	readonly binary: string
}

/** Validates the Windows/Linux desktop environment and locates the native binary. */
export const desktopHost = (): DesktopHost => {
	const current = process.platform
	if (current !== "win32" && current !== "linux") throw new Error("Unsupported desktop platform")
	// CEF child windows need an X11 parent. Use XWayland on Wayland desktops.
	if (current === "linux") {
		if (!process.env.DISPLAY) throw new Error("Bark needs X11 or XWayland (DISPLAY)")
		delete process.env.WAYLAND_DISPLAY
		delete process.env.WAYLAND_SOCKET
	}
	return {
		platform: current,
		binary: join(appDirectory, "release", current === "win32" ? "bark-rune.exe" : "bark-rune"),
	}
}
