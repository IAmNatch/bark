/** Exercise the real child window and engine without touching a user's profile or the network. */
import { appDirectory } from "../app-directory.ts"
import { Data, Deferred, Effect, Schema } from "effect"
import { sealedCookieKey } from "../engine/cookie-key.ts"
import { CookieKey } from "../content/profile-store.ts"
import { mkdtempSync, rmSync } from "node:fs"
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { once } from "node:events"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "../engine/chromium/engine.ts"
import { nativeProcess } from "../engine/portable/process.ts"
import { forwardLink, receiveLinks } from "./activation.ts"
import { helper } from "./System.ts"
import { desktopHost } from "./host.ts"

const { binary, platform } = desktopHost()

class SmokeFailed extends Data.TaggedError("SmokeFailed")<{ readonly message: string }> {}
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
const site = Effect.acquireRelease(
	Effect.promise(async () => {
		const server = createServer((req, res) => {
			if (req.url === "/favicon.png") {
				res.writeHead(200, { "content-type": "image/png" })
				res.end(Buffer.from(png, "base64"))
				return
			}
			res.writeHead(200, { "content-type": "text/html" })
			res.end('<title>Bark smoke</title><link rel="icon" href="/favicon.png">')
		})
		server.listen(0, "127.0.0.1")
		await once(server, "listening")
		return server
	}),
	(server) =>
		Effect.sync(() => {
			server.close()
			server.closeAllConnections()
		}),
)
const widgetSmoke = Effect.callback<void, SmokeFailed>((resume) => {
	const dir = appDirectory
	const child = spawn(join(dir, platform === "win32" ? "widget.exe" : "widget"), [join(dir, "widget.js")], {
		windowsHide: true,
		stdio: ["pipe", "pipe", "inherit"],
	})
	const fail = () => resume(Effect.fail(new SmokeFailed({ message: "Widget runtime failed" })))
	child.once("error", fail)
	child.stdin.once("error", fail)
	child.once("close", (code) => {
		if (code === 0 && output.trim() === "ready") resume(Effect.void)
		else fail()
	})
	let output = ""
	child.stdout.setEncoding("utf8").on("data", (chunk) => {
		output += chunk
		if (output.includes("\n")) {
			if (output.trim() === "ready") child.stdin.end()
			else fail()
		}
	})
	child.stdin.write(
		JSON.stringify({
			_tag: "start",
			route: { surface: "sidebar", command: "" },
			data: { shared: null, status: "Loading", rows: [] },
			source: 'if(typeof process !== "undefined" || typeof require !== "undefined" || typeof fetch !== "undefined" || !globalThis.Bark) throw Error(); setTimeout(()=>Promise.resolve().then(()=>__post("ready")),1)',
		}) + "\n",
	)
	return Effect.sync(() => {
		child.kill()
	})
})
const smoke = Effect.gen(function* () {
	yield* widgetSmoke.pipe(Effect.timeout("15 seconds"))
	const server = yield* site
	const address = server.address()
	if (!address || typeof address === "string")
		return yield* new SmokeFailed({ message: "Could not start check site" })
	const root = yield* Effect.acquireRelease(
		Effect.sync(() => mkdtempSync(join(tmpdir(), "bark-smoke-"))),
		(dir) => Effect.sync(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 })),
	)
	const url = "http://127.0.0.1:" + address.port + "/"
	yield* receiveLinks(root, (link) => link === url)
	if (!(yield* Effect.promise(() => forwardLink(root, url))))
		return yield* new SmokeFailed({ message: "Profile activation failed" })
	const host = yield* nativeProcess(binary, appDirectory, (line) => !line.startsWith("{"))
	const system = helper(platform, appDirectory)
	const memory = yield* system.request({ op: "memory" }).pipe(Effect.timeout("15 seconds"))
	if (
		!memory ||
		typeof memory !== "object" ||
		!("total" in memory) ||
		typeof memory.total !== "number" ||
		memory.total <= 0
	)
		return yield* new SmokeFailed({ message: "Missing system memory" })
	if (platform === "win32") {
		const value = "Bark sync test ✓"
		const wrapped = yield* system.request({ op: "syncProtect", value }).pipe(Effect.timeout("15 seconds"))
		if (
			typeof wrapped !== "string" ||
			wrapped === value ||
			(yield* system
				.request({ op: "syncUnlock", value: wrapped })
				.pipe(Effect.timeout("15 seconds"))) !== value
		)
			return yield* new SmokeFailed({ message: "Windows sync protection failed" })
		// The cookie store's key, sealed by DPAPI in the profile: made once, the same key on the next launch.
		const decodeText = Schema.decodeUnknownEffect(Schema.String)
		const seal = {
			protect: (value: string) =>
				system.request({ op: "syncProtect", value }).pipe(Effect.flatMap(decodeText)),
			unlock: (value: string) =>
				system.request({ op: "syncUnlock", value }).pipe(Effect.flatMap(decodeText)),
		}
		const launch = Effect.gen(function* () {
			const { key } = yield* CookieKey
			return yield* key
		}).pipe(
			Effect.provide(sealedCookieKey(join(root, "cookie-store.key"), seal)),
			Effect.map((key) => Buffer.from(key).toString("hex")),
			Effect.timeout("30 seconds"),
		)
		const [first, second] = [yield* launch, yield* launch]
		if (first !== second || first.length !== 64)
			return yield* new SmokeFailed({ message: "The cookie store's key did not keep" })
	}
	const page = host.pages(chromium, root).transport
	host.write(JSON.stringify({ op: "window", role: "main", id: 1, width: 1200, height: 800 }))
	const icon = yield* Deferred.make<void>()
	const stopIcon = page.listen((event) => {
		if (event._tag === "Favicon" && event.id === 2 && event.icon.startsWith("data:image/png;base64,"))
			Deferred.doneUnsafe(icon, Effect.void)
	})
	const created = yield* Deferred.make<void>()
	const stop = page.listen((event) => {
		if (event._tag === "Ready" && event.id === 2) Deferred.doneUnsafe(created, Effect.void)
	})
	page.send({ op: "create", id: 2, profile: "main", store: "test" })
	page.send({ op: "bounds", id: 2, rect: { x: 200, y: 50, width: 900, height: 700 } })
	host.write(JSON.stringify({ op: "stack", id: 1, pages: [2] }))
	yield* Deferred.await(created).pipe(Effect.timeout("15 seconds"), Effect.ensuring(Effect.sync(stop)))
	page.send({
		op: "navigate",
		id: 2,
		url,
	})
	// A missing event pump leaves the CEF child at its initial 1x1 size.
	const loaded = Effect.gen(function* () {
		yield* Effect.sleep("200 millis")
		const ready = yield* page.request({
			op: "script",
			id: 2,
			code: 'document.title === "Bark smoke" && innerWidth > 100 && innerHeight > 100',
		})
		if (ready !== true) return yield* new SmokeFailed({ message: "Chromium has not loaded and resized" })
	}).pipe(Effect.retry({ times: 100 }), Effect.timeout("30 seconds"))
	yield* Effect.raceFirst(
		loaded,
		host.exit.pipe(
			Effect.flatMap((exit) =>
				Effect.fail(new SmokeFailed({ message: "Rune exited " + JSON.stringify(exit) })),
			),
		),
	)
	yield* Deferred.await(icon).pipe(Effect.timeout("10 seconds"), Effect.ensuring(Effect.sync(stopIcon)))
	const secondary = yield* Deferred.make<void>()
	const unsubscribe = host.chromeEvents.listen((event) => {
		if (event._tag === "Size" && event.id === 3 && event.width > 100)
			Deferred.doneUnsafe(secondary, Effect.void)
	})
	const send = (cmd: Readonly<Record<string, unknown>>) => host.write(JSON.stringify(cmd))
	send({ op: "window", id: 3, role: "little", width: 620, height: 480, minWidth: 420, minHeight: 320 })
	send({ op: "show", id: 3 })
	send({ op: "stack", id: 3, pages: [2] })
	page.send({ op: "bounds", id: 2, rect: { x: 0, y: 0, width: 500, height: 400 } })
	yield* Deferred.await(secondary).pipe(
		Effect.timeout("10 seconds"),
		Effect.ensuring(Effect.sync(unsubscribe)),
	)
	yield* loaded
	send({ op: "stack", id: 1, pages: [2] })
	send({ op: "close", id: 3 })
	yield* loaded
	const pixels = yield* host
		.ask({ op: "pixels", id: 0, size: 2, value: png })
		.pipe(Effect.timeout("5 seconds"))
	if (typeof pixels !== "string" || Buffer.from(pixels, "base64").length !== 16)
		return yield* new SmokeFailed({ message: "Invalid image response" })
	page.send({ op: "dispose", id: 2 })
})
await Effect.runPromise(Effect.scoped(smoke))
console.log("Rune and Chromium smoke passed")
