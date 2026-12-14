/** Builds, runs or starts Bark: the AppKit and Rune host, which only builds on macOS. */
import { join } from "node:path"

const [action, ...args] = process.argv.slice(2)
if (action !== "dev" && action !== "build" && action !== "start")
	throw new Error("Expected dev, build or start")
if (process.platform !== "darwin") {
	console.error("Bark is a macOS app: it builds and runs only on macOS, with Swift and Rust.")
	process.exit(1)
}
const shell = join(import.meta.dirname, "..")
const run = (cmd: string[]) => {
	const result = Bun.spawnSync(cmd, { cwd: shell, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
	if (!result.success) process.exit(result.exitCode || 1)
}
if (action === "build") run(["bun", "scripts/rune.ts", "--build-only"])
else if (action === "dev" || args.includes("--smoke")) run(["bun", "scripts/rune.ts", ...args])
else run(["node", "dist/rune/main.js", ...args])
