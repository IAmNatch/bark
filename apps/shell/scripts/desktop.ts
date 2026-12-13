/** Default desktop entry. The AppKit host only builds on macOS. */
import { join } from "node:path"
const [action, ...args] = process.argv.slice(2)
if (action !== "dev" && action !== "build" && action !== "start")
	throw new Error("Expected dev, build or start")
const shell = join(import.meta.dirname, "..")
const root = join(shell, "../..")
const workspace = process.cwd() === root
const ui = process.cwd() === join(root, "apps/ui")
const run = (cmd: string[], cwd = shell) => {
	const result = Bun.spawnSync(cmd, { cwd, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
	if (!result.success) process.exit(result.exitCode || 1)
}
if (process.platform === "darwin") {
	if (action === "build") run(["bun", "scripts/rune.ts", "--build-only"])
	else if (action === "dev" || args.includes("--smoke")) run(["bun", "scripts/rune.ts", ...args])
	else run(["node", "dist/rune/main.js", ...args])
} else if (ui) run(["bun", "run", action + ":electron", ...args], process.cwd())
else if (workspace && action !== "start") {
	run(["bun", "run", action + ":electron", ...args], root)
} else run(["bun", "run", action + ":electron", ...args])
