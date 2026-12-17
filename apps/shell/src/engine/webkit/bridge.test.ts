import { describe, expect, it } from "vitest"
import { Deferred, Effect, Fiber, Stream } from "effect"
import { TestClock } from "effect/testing"
import { constVoid } from "effect/Function"
import { type Download, DownloadEvent } from "@bark/engine"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { makeDownloads } from "../portable/downloads.ts"
import { Event } from "../portable/transport.ts"
import { makeView } from "../portable/view.ts"
import { webKitBuild, webKitEngine } from "./engine.ts"
import { webKit } from "./bridge.ts"
import { nativeLine } from "../portable/native.ts"

/** WebKit's pages on a native line: `receive` is what WebKit says, on lines carrying its tag. */
const webKitTransport = (write: (line: string) => void, stop: () => void) => {
	const line = nativeLine(write, stop)
	return {
		...line,
		transport: line.pages(webKit, "/bark").transport,
		receive: (said: string) => line.receive(said.replace(/^\{/, '{"engine":"webkit",')),
		/** What the host says, on its untagged lines. */
		hostSays: line.receive,
	}
}
/** What every command and request sent to WebKit's pages carries. */
const tagged = { engine: "webkit" }

const script = { op: "script", id: 1, code: "1" } as const
const result = (id: number, value: number) => JSON.stringify({ _tag: "Result", id, value })

describe("WebKit replies", () => {
	it("accepts a synchronous reply and propagates a failed write", async () => {
		const { transport, receive } = webKitTransport(() => receive(result(1, 42)), constVoid)
		expect(await Effect.runPromise(transport.request(script))).toBe(42)
		const error = new Error("Pipe closed")
		const broken = webKitTransport(() => {
			throw error
		}, constVoid)
		expect((await Effect.runPromise(Effect.flip(broken.transport.request(script)))).cause).toBe(error)
	})

	it("times out on the Effect clock and ignores a late reply on the next request", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const { transport, receive } = webKitTransport(constVoid, constVoid)
				const request = transport.request(script)
				const first = yield* Effect.forkChild(Effect.flip(request))
				yield* TestClock.adjust("15 seconds")
				expect((yield* Fiber.join(first)).cause).toBe("WebKit request timed out")
				const second = yield* Effect.forkChild(request)
				yield* TestClock.adjust(0)
				receive(result(1, 1))
				receive(result(2, 2))
				expect(yield* Fiber.join(second)).toBe(2)
			}).pipe(Effect.provide(TestClock.layer())),
		))

	it("waits on a person's answer for as long as it takes, past a request's deadline", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const lines: Array<string> = []
				const { ask, hostSays } = webKitTransport((line) => lines.push(line), constVoid)
				const answer = yield* Effect.forkChild(ask({ op: "ask", id: 0, message: "Delete?" }))
				yield* TestClock.adjust("10 minutes")
				expect(answer.pollUnsafe()).toBeUndefined()
				expect(lines.map((line) => JSON.parse(line))).toEqual([
					{ op: "ask", id: 0, message: "Delete?", serial: 1 },
				])
				hostSays(JSON.stringify({ _tag: "Result", id: 1, value: { button: 1, checked: false } }))
				expect(yield* Fiber.join(answer)).toEqual({ button: 1, checked: false })
			}).pipe(Effect.provide(TestClock.layer())),
		))

	it("hands a failed load on under the net error its WebKit code means", () => {
		const { transport, receive } = webKitTransport(constVoid, constVoid)
		const heard: Array<unknown> = []
		transport.listen((event) => heard.push(event))
		const failed = (fields: { message: string; domain?: string; code?: number }) =>
			receive(JSON.stringify({ _tag: "Failed", id: 7, ...fields }))
		failed({
			message: "A server with the specified hostname could not be found.",
			domain: "NSURLErrorDomain",
			code: -1003,
		})
		failed({ message: "Plug-in handled load", domain: "WebKitErrorDomain", code: 204 })
		failed({ message: "Native view unavailable" })
		expect(heard).toEqual([
			{
				_tag: "Failed",
				id: 7,
				message: "A server with the specified hostname could not be found.",
				code: -105,
			},
			{ _tag: "Failed", id: 7, message: "Plug-in handled load", code: -3 },
			{ _tag: "Failed", id: 7, message: "Native view unavailable", code: -2 },
		])
	})

	it("reads what a page asks of the person, and names a certificate's fault as the browser does", () => {
		const { transport, receive } = webKitTransport(constVoid, constVoid)
		const heard: Array<unknown> = []
		transport.listen((event) => heard.push(event))
		const said = (event: Readonly<Record<string, unknown>>) => receive(JSON.stringify(event))
		const untrusted = {
			_tag: "Certificate",
			id: 7,
			url: "https://bad.example/",
			error: "The certificate for this server is invalid.",
			fingerprint: "sha256/abc",
			mainFrame: true,
		}
		said({ ...untrusted, serial: 1, code: -67843 })
		said({ ...untrusted, serial: 2 })
		said({ _tag: "SignIn", id: 7, serial: 3, host: "a.example:8080", realm: "Staff", proxy: false })
		said({ _tag: "External", id: 7, serial: 4, url: "mailto:a@b.example", source: "", mainFrame: true })
		said({ _tag: "Open", id: 7, url: "https://a.example/", disposition: "BackgroundTab" })
		said({ _tag: "Open", id: 7, url: "https://a.example/" })
		said({ _tag: "Audio", id: 7, audible: true })
		said({ _tag: "Found", id: 7, request: 2, found: true, matches: 4, active: 1 })
		said({ _tag: "Found", id: 7, request: 3, found: false })
		// A place the browser has no name for is not a place: the line is dropped whole.
		said({ _tag: "Open", id: 7, url: "https://a.example/", disposition: "Sideways" })
		expect(heard).toEqual([
			{ ...untrusted, serial: 1, error: "net::ERR_CERT_AUTHORITY_INVALID" },
			{ ...untrusted, serial: 2, error: "net::ERR_CERT_INVALID" },
			{ _tag: "SignIn", id: 7, serial: 3, host: "a.example:8080", realm: "Staff", proxy: false },
			{ _tag: "External", id: 7, serial: 4, url: "mailto:a@b.example", source: "", mainFrame: true },
			{ _tag: "Open", id: 7, url: "https://a.example/", disposition: "BackgroundTab" },
			{ _tag: "Open", id: 7, url: "https://a.example/" },
			{ _tag: "Audio", id: 7, audible: true },
			{ _tag: "Found", id: 7, request: 2, found: true, matches: 4, active: 1 },
			{ _tag: "Found", id: 7, request: 3, found: false },
		])
	})

	it("writes each answer to a page's question as one line", () => {
		const lines: Array<string> = []
		const { transport } = webKitTransport((line) => lines.push(line), constVoid)
		transport.send({ op: "credentials", id: 7, serial: 3, username: "ada", password: "lovelace" })
		transport.send({ op: "credentials", id: 7, serial: 5 })
		transport.send({ op: "trust", id: 7, serial: 1, value: true })
		transport.send({ op: "external", id: 7, serial: 4, value: false })
		transport.send({ op: "popup", id: 7, url: "https://a.example/window" })
		transport.send({ op: "stopFind", id: 7, clear: true })
		transport.send({ op: "mute", id: 7, value: true })
		transport.send({ op: "background", id: 7, value: "#00000000" })
		expect(lines.map((line) => JSON.parse(line))).toEqual([
			{ op: "credentials", id: 7, serial: 3, username: "ada", password: "lovelace", ...tagged },
			{ op: "credentials", id: 7, serial: 5, ...tagged },
			{ op: "trust", id: 7, serial: 1, value: true, ...tagged },
			{ op: "external", id: 7, serial: 4, value: false, ...tagged },
			{ op: "popup", id: 7, url: "https://a.example/window", ...tagged },
			{ op: "stopFind", id: 7, clear: true, ...tagged },
			{ op: "mute", id: 7, value: true, ...tagged },
			{ op: "background", id: 7, value: "#00000000", ...tagged },
		])
	})

	it("ends pending scripts when the page closes and rejects further requests after shutdown", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const sent = yield* Deferred.make<void>()
				const { transport, receive, quit } = webKitTransport(
					() => Deferred.doneUnsafe(sent, Effect.void),
					constVoid,
				)
				const { view, receive: pageEvent } = makeView(transport, 1, "test", constVoid, constVoid)
				pageEvent({ _tag: "Ready", id: 1 })
				const run = yield* Effect.forkChild(Effect.flip(view.page.run("1")))
				yield* Deferred.await(sent)
				view.page.close()
				expect(yield* Fiber.join(run)).toMatchObject({
					_tag: "ScriptFailed",
					cause: { _tag: "ViewFailed" },
				})
				receive(result(1, 42))
				quit()
				expect((yield* Effect.flip(transport.request(script))).cause).toBe("WebKit stopped")
			}).pipe(Effect.timeout("2 seconds")),
		))
})

describe("WebKit downloads on the line", () => {
	const lines = () => {
		const sent: Array<unknown> = []
		const bridge = webKitTransport((line) => sent.push(JSON.parse(line)), constVoid)
		const heard: Array<Event> = []
		bridge.transport.listen((event) => heard.push(event))
		return { ...bridge, sent, heard }
	}

	it("reads what the host says of a download, with or without a page and a size", () => {
		const { receive, heard } = lines()
		const say = (event: Readonly<Record<string, unknown>>) => receive(JSON.stringify(event))
		say({
			_tag: "Download",
			id: 3,
			profile: "work",
			page: 12,
			url: "https://a.example/f.zip",
			name: "f.zip",
		})
		say({
			_tag: "Download",
			id: 4,
			profile: "work",
			url: "blob:https://a.example/1",
			name: "a.txt",
			total: 9,
		})
		say({ _tag: "DownloadProgress", id: 3, received: 5_000_000_000, total: 0 })
		say({
			_tag: "DownloadDone",
			id: 3,
			state: "Interrupted",
			message: "The network connection was lost.",
		})
		say({ _tag: "DownloadDone", id: 4, state: "Completed" })
		expect(heard).toEqual([
			{
				_tag: "Download",
				id: 3,
				profile: "work",
				page: 12,
				url: "https://a.example/f.zip",
				name: "f.zip",
			},
			{
				_tag: "Download",
				id: 4,
				profile: "work",
				url: "blob:https://a.example/1",
				name: "a.txt",
				total: 9,
			},
			{ _tag: "DownloadProgress", id: 3, received: 5_000_000_000, total: 0 },
			{
				_tag: "DownloadDone",
				id: 3,
				state: "Interrupted",
				message: "The network connection was lost.",
			},
			{ _tag: "DownloadDone", id: 4, state: "Completed" },
		])
	})

	it("writes each thing the shell says of a download as one line", () => {
		const { transport, sent } = lines()
		transport.send({
			op: "download",
			id: 0,
			profile: "work",
			store: null,
			url: "https://a.example/f.zip",
		})
		transport.send({ op: "downloadTo", id: 0, download: 3, path: "/Users/someone/Downloads/f.zip.part" })
		transport.send({ op: "downloadPause", id: 0, download: 3 })
		transport.send({ op: "downloadResume", id: 0, download: 3 })
		transport.send({ op: "downloadCancel", id: 0, download: 3 })
		expect(sent).toEqual([
			{
				op: "download",
				id: 0,
				profile: "work",
				store: null,
				url: "https://a.example/f.zip",
				...tagged,
			},
			{ op: "downloadTo", id: 0, download: 3, path: "/Users/someone/Downloads/f.zip.part", ...tagged },
			{ op: "downloadPause", id: 0, download: 3, ...tagged },
			{ op: "downloadResume", id: 0, download: 3, ...tagged },
			{ op: "downloadCancel", id: 0, download: 3, ...tagged },
		])
	})

	it("places a download the host announces, and gives its file its name when the host says it is whole", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const folder = mkdtempSync(join(tmpdir(), "bark-lines-"))
				yield* Effect.addFinalizer(() => Effect.sync(() => rmSync(folder, { recursive: true })))
				const { transport, receive, sent } = lines()
				const items: Array<Download> = []
				const downloads = makeDownloads(
					transport,
					() => (item) => {
						items.push(item)
						item.saveTo(join(folder, item.suggestedName))
					},
					() => undefined,
				)
				transport.listen(
					Event.matchOrElse(
						{
							Download: downloads.started,
							DownloadProgress: downloads.progressed,
							DownloadDone: downloads.ended,
						},
						constVoid,
					),
				)
				const say = (event: Readonly<Record<string, unknown>>) => receive(JSON.stringify(event))
				say({
					_tag: "Download",
					id: 7,
					profile: "default",
					url: "https://a.example/n",
					name: "notes.txt",
				})
				const part = join(folder, "notes.txt.part")
				expect(sent).toEqual([{ op: "downloadTo", id: 0, download: 7, path: part, ...tagged }])
				const item = items[0]!
				const events = yield* Effect.forkChild(Stream.runCollect(item.events))
				yield* Effect.yieldNow
				// The host writes where it was told, and says how far it is.
				writeFileSync(part, "notes")
				say({ _tag: "DownloadProgress", id: 7, received: 5, total: 5 })
				expect([item.receivedBytes(), item.totalBytes(), item.state()]).toEqual([5, 5, "Progressing"])
				say({ _tag: "DownloadDone", id: 7, state: "Completed" })
				expect(item.state()).toBe("Completed")
				expect(readFileSync(join(folder, "notes.txt"), "utf8")).toBe("notes")
				expect(yield* Fiber.join(events)).toEqual([
					DownloadEvent.Updated(),
					DownloadEvent.Done({ state: "Completed" }),
				])
				// A whole file the host never wrote is not one to open.
				say({
					_tag: "Download",
					id: 8,
					profile: "default",
					url: "https://a.example/m",
					name: "m.txt",
				})
				say({ _tag: "DownloadDone", id: 8, state: "Completed" })
				expect(items[1]!.state()).toBe("Interrupted")
			}).pipe(Effect.scoped),
		))
})

describe("WebKit's version", () => {
	it("is the build its framework names, for diagnostics", () => {
		const plist = `<dict>
	<key>CFBundleShortVersionString</key>
	<string>21624</string>
	<key>CFBundleVersion</key>
	<string>21624.5.1.11.3</string>
</dict>`
		expect(webKitBuild(plist)).toBe("21624.5.1.11.3")
		expect(webKitBuild("<dict></dict>")).toBeUndefined()
		expect(webKitEngine().runtimeVersions?.node).toBe(process.versions.node)
	})
})
