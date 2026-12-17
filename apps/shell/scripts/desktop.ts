/** Builds, runs or starts Bark: the Rune host. */
import { join } from "node:path"
import { announce, launchMode } from "./headless.ts"

const [action, ...args] = process.argv.slice(2)
if (action !== "dev" && action !== "build" && action !== "start")
	throw new Error("Expected dev, build or start")
const shell = join(import.meta.dirname, "..")
const run = (cmd: string[]) => {
	// The environment as it is now, `BARK_HEADLESS` included: Bun passes the one it started with otherwise.
	const result = Bun.spawnSync(cmd, {
		cwd: shell,
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
		env: process.env,
	})
	if (!result.success) process.exit(result.exitCode || 1)
}
// The build runs in this Bun, which compiles the shell (`scripts/rune.ts`), not whichever is on the PATH.
// It decides whether the run is headless (`headless.ts`), from the same terminal and flags.
// A build is what the app is packed from: the native process as Bark ships it (`--ship`).
if (action === "build") run([process.execPath, "scripts/rune.ts", "--build-only", "--ship"])
else if (action === "dev" || args.includes("--smoke")) run([process.execPath, "scripts/rune.ts", ...args])
else {
	const mode =
		process.platform === "darwin"
			? launchMode(args, process.env, process.stdin.isTTY === true)
			: { headless: false, reason: "not macOS", args }
	if (process.platform === "darwin") console.log(announce(mode))
	process.env.BARK_HEADLESS = mode.headless ? "1" : "0"
	run([
		join(shell, "dist/rune", process.platform === "win32" ? "bark-shell.exe" : "bark-shell"),
		...mode.args,
	])
}
