import { spawn } from "node:child_process"
import { join } from "node:path"
import { WIDGET_LIMITS, type Launch } from "./Widgets.ts"

/** One JavaScriptCore process running the mod runtime in `dir`. */
export const helperProcess =
	(dir: string): Launch =>
	({ line, gone }) => {
		const child = spawn(
			join(dir, process.platform === "win32" ? "widget.exe" : "widget"),
			[join(dir, "widget.js")],
			{
				windowsHide: true,
				stdio: ["pipe", "pipe", "ignore"],
				env: {},
			},
		)
		child.on("error", gone)
		child.stdin.on("error", gone)
		child.on("exit", gone)
		// Split by hand: a line reader would buffer a message that never ends.
		let rest = ""
		child.stdout.setEncoding("utf8")
		child.stdout.on("data", (chunk: string) => {
			rest += chunk
			for (let end = rest.indexOf("\n"); end >= 0; end = rest.indexOf("\n")) {
				line(rest.slice(0, end))
				rest = rest.slice(end + 1)
			}
			if (rest.length > WIDGET_LIMITS.line) {
				rest = ""
				gone()
			}
		})
		return {
			write: (text) => {
				if (child.stdin.writableLength > WIDGET_LIMITS.backlog || !child.stdin.writable) return false
				child.stdin.write(text + "\n")
				return true
			},
			kill: () => {
				child.stdin.destroy()
				child.stdout.destroy()
				child.kill("SIGKILL")
			},
		}
	}
