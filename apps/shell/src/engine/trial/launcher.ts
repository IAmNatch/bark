/** Development only. Each window owns its browser runtime, storage and process lifetime. */
import { fork, type ChildProcess } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { trialUrl } from "../trial.ts"

const hybrid = process.argv[2] === "--hybrid"
const input = process.argv[hybrid ? 3 : 2]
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
	writeFileSync(join(profile, "intro.json"), JSON.stringify({ played: true }))
	console.log("Starting", hybrid ? "Bark Hybrid" : engine)
	const child = fork(join(import.meta.dirname, engine + ".js"), [], {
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
			BARK_WINDOW: smoke && !hybrid ? "hidden" : undefined,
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
		if (address && !hybrid) open(engine === "webkit" ? "chromium" : "webkit", address.href)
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
	}, 60_000).unref()
}

const initial = hybrid ? "chromium" : "webkit"
if (fairPlay) {
	open("webkit", "https://www.ezdrm.com/demonstration-of-shaka-player-security-ezdrm")
} else if (smoke || !input) {
	const page = readFileSync(join(import.meta.dirname, "../src/engine/trial/check.html"), "utf8").replace(
		"<!-- bark-mark -->",
		readFileSync(join(import.meta.dirname, "../../../assets/brand/mark.svg"), "utf8"),
	)
	const { createServer } = await import("node:http")
	const server = createServer((request, response) => {
		if (!smoke && request.url === "/") console.log("Serving the engine check")
		response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" })
		response.end(page)
	})
	server.listen(0, "127.0.0.1", () => {
		const address = server.address()
		if (!address || typeof address === "string") throw new Error("No local smoke test address")
		server.unref()
		const url = "http://127.0.0.1:" + address.port + "/"
		console.log("Engine check", url)
		open(initial, smoke ? url + "test?one=1#fragment" : url)
	})
} else {
	const url = trialUrl(netflix ? "https://www.netflix.com/login" : input)
	if (!url) throw new Error("Expected an HTTP or HTTPS address")
	open(initial, url.href)
}
