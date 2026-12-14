/** Development only: runs Bark Rune's smoke test against the local check site on a throwaway profile. */
import { fork } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { serveCheck } from "./check.ts"

const profile = mkdtempSync(join(tmpdir(), "bark-rune-"))
let stopping = false
console.log("Starting Bark Rune")
const child = fork(join(import.meta.dirname, "smoke-main.js"), [], {
	env: {
		...process.env,
		BARK_PROFILE_DIR: profile,
		BARK_TELEMETRY: "0",
		BARK_CONTROL: "0",
		BARK_EXTENSIONS: "",
		BARK_TRIAL_SMOKE: "1",
		// Native mouse events require a visible AppKit window.
		BARK_WINDOW: process.env.BARK_RUNE_INPUT === "offscreen" ? "hidden" : undefined,
	},
})
const stop = () => {
	stopping = true
	child.kill()
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stop)

const pending = [await serveCheck(true)]
let ready = false
// BOUNDARY: accept a readiness signal from the browser process.
child.on("message", (value: unknown) => {
	if (value !== "ready" || ready) return
	ready = true
	for (const address of pending.splice(0)) child.send(address)
})
child.on("error", (error) => console.error("Bark Rune", error))
child.once("close", (code) => {
	rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
	if (code !== 0 && !stopping) {
		console.error("Bark Rune stopped unexpectedly")
		process.exitCode = 1
	}
})

setTimeout(() => {
	console.error("Engine trial timed out")
	process.exitCode = 1
	stop()
}, 90_000).unref()
