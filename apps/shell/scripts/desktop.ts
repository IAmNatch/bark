/** Builds, runs or starts Bark: the Rune host. */
import { join } from "node:path"

const [action, ...args] = process.argv.slice(2)
if (action !== "dev" && action !== "build" && action !== "start")
	throw new Error("Expected dev, build or start")
const shell = join(import.meta.dirname, "..")
const run = (cmd: string[]) => {
	const result = Bun.spawnSync(cmd, { cwd: shell, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
	if (!result.success) process.exit(result.exitCode || 1)
}
if (action === "build") run(["bun", "scripts/rune.ts", "--build-only"])
else if (action === "dev" || args.includes("--smoke")) run(["bun", "scripts/rune.ts", ...args])
else run(["node", "dist/rune/main.js", ...args])
