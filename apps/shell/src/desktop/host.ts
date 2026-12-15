import { join } from "node:path"
const current = process.platform
if (current !== "win32" && current !== "linux") throw new Error("Unsupported desktop platform")
export const platform = current
// CEF child windows need an X11 parent. Use XWayland on Wayland desktops.
if (platform === "linux") {
	if (!process.env.DISPLAY) throw new Error("Bark needs X11 or XWayland (DISPLAY)")
	delete process.env.WAYLAND_DISPLAY
	delete process.env.WAYLAND_SOCKET
}
export const binary = join(
	import.meta.dirname,
	"release",
	platform === "win32" ? "bark-rune.exe" : "bark-rune",
)
