/**
 * Development only: runs Bark Rune's smoke test against the local check site, once for each engine the
 * build has (passed by the build script), each on a throwaway profile and a check site of its own.
 *
 * Each run makes its engine the browser's (`BARK_ENGINE`), with the platform's engines after it: Chromium's
 * opens the check site in Chromium, with WebKit for the sites whose rule says so, and WebKit's runs WebKit
 * alone. Where the native process was built without Chromium only WebKit's runs.
 * `BARK_SMOKE_ENGINES=webkit` or `=chromium` picks one.
 *
 * Run one engine at a time. Visible windows need focus, and hidden windows still share
 * the GPU when replaying each input in a separate Rune process.
 *
 * A smoke run is headless unless `--visible` asks to watch it (`scripts/headless.ts`, which sets
 * `BARK_HEADLESS`): its windows are ordered in but clear and out of reach, and it never becomes the active
 * app (`native/macos/Headless.swift`), so several runs, each with a profile and a check site of its own,
 * can run beside a person's work. Its input is replayed against a copy of the Rune tree
 * (`BARK_RUNE_INPUT=offscreen`, the default); `BARK_RUNE_INPUT=appkit` sends it through AppKit instead,
 * as events made in the process, which a headless window takes too.
 */
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { Option, Schema } from "effect"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import type { Readable } from "node:stream"
import { serveCheck } from "./check.ts"
import { writeElectronFixture } from "./electron-fixture.ts"
import { writeExtensionFixture } from "./extension-fixture.ts"

/** An engine's run, by its tag. */
type Engine = string

const built: ReadonlyArray<Engine> = process.argv.slice(2)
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
/** How the run's input reaches Rune: replayed offscreen unless `BARK_RUNE_INPUT=appkit`. */
const input = process.env.BARK_RUNE_INPUT === "appkit" ? "appkit" : "offscreen"
const children = new Set<ReturnType<typeof spawn>>()
/** Whether the trial is stopping (a signal, or its time ran out): it fails, and starts no other run. */
let stopping = false
const stop = () => {
	stopping = true
	process.exitCode = 1
	for (const child of children) child.kill()
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stop)

/** Each line a run writes, marked with its engine. */
const mark = (from: Readable | null, engine: Engine, to: NodeJS.WriteStream) => {
	if (!from) return
	createInterface({ input: from }).on("line", (line) => to.write(`[${engine}] ${line}\n`))
}

/** Where macOS writes a crashed process's report. */
const REPORTS = join(homedir(), "Library/Logs/DiagnosticReports")

/** What a crash report says of the process it is about: its id, its parent's, and who answers for it. */
const ReportHeader = Schema.Struct({
	pid: Schema.optional(Schema.Int),
	parentPid: Schema.optional(Schema.Int),
	responsiblePid: Schema.optional(Schema.Int),
})
const readHeader = Schema.decodeUnknownOption(Schema.fromJsonString(ReportHeader))

/**
 * The crash reports written since `since` by the run's process `root` and the processes under it: the
 * native process (`bark-rune`) and Chromium's helpers. Another Bark running beside it is not this run's.
 */
const crashReportsSince = (since: number, root: number | undefined) => {
	if (process.platform !== "darwin" || root === undefined || !existsSync(REPORTS)) return []
	// A report is a line of JSON about the report, then the report as JSON.
	const reports = readdirSync(REPORTS)
		.filter((name) => name.endsWith(".ips") && statSync(join(REPORTS, name)).mtimeMs >= since)
		.flatMap((name) => {
			const body = readFileSync(join(REPORTS, name), "utf8")
			const header = Option.getOrUndefined(readHeader(body.slice(body.indexOf("\n") + 1)))
			return header ? [{ name, ...header }] : []
		})
	const ours = new Set([root])
	const found = new Set<string>()
	// Each pass takes the reports of processes under one already found.
	for (let grew = true; grew;) {
		grew = false
		for (const report of reports) {
			if (found.has(report.name)) continue
			if (
				[report.pid, report.parentPid, report.responsiblePid].some(
					(pid) => pid !== undefined && ours.has(pid),
				)
			) {
				found.add(report.name)
				if (report.pid !== undefined) ours.add(report.pid)
				grew = true
			}
		}
	}
	return [...found]
}

/** One smoke run: whether it passed. */
const run = async (engine: Engine) => {
	const address = await serveCheck(true)
	// Stopped while the check site started: no process is made that nothing would stop.
	if (stopping) return false
	const profile = mkdtempSync(join(tmpdir(), `bark-rune-${engine}-`))
	// What the Electron Bark left, whose sign-in the run brings over (`checkElectronSignIns`).
	writeElectronFixture(profile)
	// An extension with a popup, opened from its button (`checkExtensionPopup`).
	writeExtensionFixture(profile)
	console.log(`[${engine}] Starting Bark Rune`)
	// The shell as it ships, compiled ahead of time (`scripts/rune.ts`), with a channel for the check site.
	const shell = join(import.meta.dirname, process.platform === "win32" ? "smoke-main.exe" : "smoke-main")
	const child = spawn(shell, [], {
		stdio: ["pipe", "pipe", "pipe", "ipc"],
		env: {
			...process.env,
			BARK_ENGINE: engine,
			BARK_PROFILE_DIR: profile,
			BARK_TELEMETRY: "0",
			BARK_CONTROL: "0",
			BARK_EXTENSIONS: "",
			BARK_TRIAL_SMOKE: "1",
			BARK_RUNE_INPUT: input,
			// Headless unless the build script was asked to show it (`scripts/rune.ts`).
			BARK_HEADLESS: process.env.BARK_HEADLESS === "0" ? "0" : "1",
			// Clear Key, which every Chromium has, watched as Widevine is, so the check site's player can fail
			// on purpose and move its site to WebKit (`checkWidevineHandoff`).
			BARK_WIDEVINE_KEY_SYSTEMS: "org.w3.clearkey",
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
	const started = Date.now()
	const code = await new Promise<number | null>((resolve) => child.once("close", resolve))
	children.delete(child)
	rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
	// A fuzz run passes only if no process of Bark's crashed meanwhile, a helper of Chromium's included,
	// which may go without stopping the run.
	const crashes = fuzzing ? crashReportsSince(started, child.pid) : []
	if (crashes.length > 0) {
		console.error(`[${engine}] Crash reports were written during the run:`, crashes.join(", "))
		return false
	}
	if (code === 0 || stopping) return code === 0
	console.error(`[${engine}] Bark Rune stopped unexpectedly`)
	return false
}

/** A fuzz run's minutes (`fuzz.ts`), on top of the first launch each engine's run makes. */
const fuzzMinutes = Number(process.env.BARK_FUZZ_MINUTES ?? 0) || 0
const fuzzing = process.env.BARK_FUZZ_SEED !== undefined
// Each engine runs every check in about a minute here and up to three on a release runner, slower than the PR's.
const limit = (150_000 + fuzzMinutes * 60_000) * engines.length
setTimeout(() => {
	console.error("Engine trial timed out")
	stop()
}, limit).unref()

const passed: Array<boolean> = []
for (const engine of engines) {
	// A run stopped or timed out ends the trial: the next engine's run is not started.
	if (stopping) break
	passed.push(await run(engine))
}
if (stopping || passed.length < engines.length || passed.includes(false)) process.exitCode = 1
else console.log("Smoke passed in", engines.join(" and "))
