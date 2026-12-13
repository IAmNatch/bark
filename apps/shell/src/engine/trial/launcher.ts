/** Development only. Each window owns its browser runtime, storage and process lifetime. */
import { fork, type ChildProcess } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fairPlayDemo, serveCheck } from "./check.ts"
import { trialUrl } from "../trial.ts"

const hybrid = process.argv[2] === "--hybrid"
const rune = process.argv[2] === "--rune"
const input = process.argv[hybrid || rune ? 3 : 2]
const smoke = input === "--smoke"
const fairPlay = !hybrid && input === "--fairplay"
const netflix = !hybrid && input === "--netflix"
const loadDependency = createRequire(import.meta.url)
const hosts = new Map<string, { child: ChildProcess; send: (url: string) => void }>()
// Keep Chromium's temporary site data and CDM across idle shutdowns within one trial.
let chromiumProfile: string | undefined
let stopping = false
const stop = () => {
	stopping = true
	for (const { child } of hosts.values()) child.kill()
}
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, stop)

const open = (engine: "webkit" | "chromium", url: string) => {
	if (stopping) return
	const running = hosts.get(engine)
	if (running) {
		running.send(url)
		return
	}
	const execPath = engine === "webkit" ? process.execPath : loadDependency("electron")
	const profile =
		engine === "chromium"
			? (chromiumProfile ??= mkdtempSync(join(tmpdir(), "bark-chromium-")))
			: mkdtempSync(join(tmpdir(), "bark-webkit-"))
	if (!rune) writeFileSync(join(profile, "intro.json"), JSON.stringify({ played: true }))
	console.log("Starting", rune ? "Bark Rune" : hybrid ? "Bark Hybrid" : engine)
	const child = fork(join(import.meta.dirname, rune ? "smoke-main.js" : engine + ".js"), [], {
		execPath,
		env: {
			...process.env,
			BARK_PROFILE_DIR: profile,
			BARK_TELEMETRY: "0",
			BARK_CONTROL: "0",
			BARK_EXTENSIONS: "",
			BARK_UI_URL: undefined,
			ELECTRON_RUN_AS_NODE: undefined,
			BARK_TRIAL_HYBRID: hybrid ? "1" : undefined,
			BARK_TRIAL_SMOKE: smoke ? "1" : undefined,
			BARK_TRIAL_NETFLIX: netflix ? "1" : undefined,
			BARK_TRIAL_FAIRPLAY: fairPlay ? "1" : undefined,
			// Native mouse events require a visible AppKit window.
			BARK_WINDOW:
				smoke && !hybrid && (!rune || process.env.BARK_RUNE_INPUT === "offscreen")
					? "hidden"
					: undefined,
		},
	})
	const pending = [url]
	let ready = false
	hosts.set(engine, {
		child,
		send: (url) => {
			if (!ready) pending.push(url)
			else if (child.connected) child.send(url)
		},
	})
	// BOUNDARY: accept a readiness signal or a web address from the other browser process.
	child.on("message", (value: unknown) => {
		if (value === "ready" && !ready) {
			ready = true
			for (const address of pending.splice(0)) child.send(address)
			return
		}
		if (typeof value !== "string") return
		const address = trialUrl(value)
		if (address && !hybrid && !rune) open(engine === "webkit" ? "chromium" : "webkit", address.href)
	})
	child.on("error", (error) => console.error(engine, error))
	child.once("close", (code) => {
		hosts.delete(engine)
		if (engine === "webkit") rmSync(profile, { recursive: true, force: true, maxRetries: 3 })
		if (hosts.size === 0 && chromiumProfile)
			rmSync(chromiumProfile, { recursive: true, force: true, maxRetries: 3 })
		if (code !== 0 && !stopping) {
			console.error(engine, "stopped unexpectedly")
			process.exitCode = 1
			if (smoke) stop()
		}
	})
}

if (smoke || fairPlay) {
	setTimeout(() => {
		console.error("Engine trial timed out")
		process.exitCode = 1
		stop()
	}, 90_000).unref()
}

const initial = hybrid ? "chromium" : "webkit"
if (fairPlay) {
	open("webkit", fairPlayDemo)
} else if (smoke || !input) {
	open(initial, await serveCheck(smoke))
} else {
	const url = trialUrl(netflix ? "https://www.netflix.com/login" : input)
	if (!url) throw new Error("Expected an HTTP or HTTPS address")
	open(initial, url.href)
}
