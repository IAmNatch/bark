/**
 * Development only: runs Bark Rune's smoke test against the local check site, once for each engine the
 * build has (`builtEngines`), each on a throwaway profile and a check site of its own.
 *
 * Each run makes its engine the browser's (`BARK_ENGINE`), with the platform's engines after it: Chromium's
 * opens the check site in Chromium, with WebKit for the sites whose rule says so, and WebKit's runs WebKit
 * alone. Where the native process was built without Chromium only WebKit's runs.
 * `BARK_SMOKE_ENGINES=webkit` or `=chromium` picks one.
 *
 * Offscreen (`BARK_RUNE_INPUT=offscreen`) the runs are hidden windows that share nothing, and run at
 * once. On screen they take turns: a press is delivered to the window in front, and only one can be.
 */
import { fork } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import type { Readable } from "node:stream"
import { engineTag } from "@bark/engine"
import { builtEngines } from "../../macos/engines.ts"
import { serveCheck } from "./check.ts"
import { writeElectronFixture } from "./electron-fixture.ts"

/** An engine's run, by its tag. */
type Engine = string

const built: ReadonlyArray<Engine> = builtEngines.map(engineTag)
const asked = process.env.BARK_SMOKE_ENGINES?.split(",").map((each) => each.trim())
const missing = asked?.filter((engine) => !built.includes(engine)) ?? []
if (missing.length > 0)
	throw new Error(
		`This build of Bark has no ${missing.join(" or ")}: it has ${built.join(" and ")}` +
			" (BARK_CHROMIUM=0 leaves Chromium out)",
	)
const engines = built.filter((engine) => asked === undefined || asked.includes(engine))
if (engines.length === 0)
	throw new Error("No engine to run: BARK_SMOKE_ENGINES is " + process.env.BARK_SMOKE_ENGINES)
const offscreen = process.env.BARK_RUNE_INPUT === "offscreen"
const children = new Set<ReturnType<typeof fork>>()
/** Whether the trial is stopping (a signal, or its time ran out): it fails, and starts no other run. */
let stopping = false
const stop = () => {
	stopping = true
	process.exitCode = 1
	for (const child of children) child.kill()
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stop)

/** Each line a run writes, marked with its engine, so that runs at once can be told apart. */
const mark = (from: Readable | null, engine: Engine, to: NodeJS.WriteStream) => {
	if (!from) return
	createInterface({ input: from }).on("line", (line) => to.write(`[${engine}] ${line}\n`))
}

/** One smoke run: whether it passed. */
const run = async (engine: Engine) => {
	const address = await serveCheck(true)
	// Stopped while the check site started: no process is made that nothing would stop.
	if (stopping) return false
	const profile = mkdtempSync(join(tmpdir(), `bark-rune-${engine}-`))
	// What the Electron Bark left, whose sign-in the run brings over (`checkElectronSignIns`).
	writeElectronFixture(profile)
	console.log(`[${engine}] Starting Bark Rune`)
	const child = fork(join(import.meta.dirname, "smoke-main.js"), [], {
		silent: true,
		env: {
			...process.env,
			BARK_ENGINE: engine,
			BARK_PROFILE_DIR: profile,
			BARK_TELEMETRY: "0",
			BARK_CONTROL: "0",
			BARK_EXTENSIONS: "",
			BARK_TRIAL_SMOKE: "1",
			// Native mouse events require a visible AppKit window.
			BARK_WINDOW: offscreen ? "hidden" : undefined,
		},
	})
	children.add(child)
	mark(child.stdout, engine, process.stdout)
	mark(child.stderr, engine, process.stderr)
	let ready = false
	// BOUNDARY: accept a readiness signal from the browser process.
	child.on("message", (value: unknown) => {
		if (value !== "ready" || ready) return
		ready = true
		child.send(address)
	})
	child.on("error", (error) => console.error(`[${engine}] Bark Rune`, error))
	const code = await new Promise<number | null>((resolve) => child.once("close", resolve))
	children.delete(child)
	rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
	if (code === 0 || stopping) return code === 0
	console.error(`[${engine}] Bark Rune stopped unexpectedly`)
	return false
}

const limit = 90_000 * (offscreen ? 1 : engines.length)
setTimeout(() => {
	console.error("Engine trial timed out")
	stop()
}, limit).unref()

const passed: Array<boolean> = []
if (offscreen) passed.push(...(await Promise.all(engines.map(run))))
else
	for (const engine of engines) {
		// A run stopped or timed out ends the trial: the next engine's run is not started.
		if (stopping) break
		passed.push(await run(engine))
	}
if (stopping || passed.length < engines.length || passed.includes(false)) process.exitCode = 1
else console.log("Smoke passed in", engines.join(" and "))
