import { spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { createInterface } from "node:readline"
import { Deferred, Effect, Option, Schema } from "effect"
import type { ProcessExit } from "../process.ts"
import { securityKeyDevice, securityKeys, securityKeysAvailable } from "../webauthn/host.ts"
import { installSecurityKeys } from "../webauthn/page.ts"
import { installMedia } from "./media-page.ts"
import { Event, RequestFailed, type Transport } from "../portable/transport.ts"
import { webKitDevTools } from "./devtools.ts"
import { certificateError, netError } from "./errors.ts"

const keyRequest = Schema.TaggedStruct("SecurityKey", {
	id: Schema.Int,
	serial: Schema.Int,
	origin: Schema.String,
	request: Schema.String,
})
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Union([Event, keyRequest])))
const keyScript = `(${installSecurityKeys.toString()})()(request => window.webkit.messageHandlers.securityKey.postMessage(request))`
/** The page's own handle on its handler, taken before the page's scripts can replace `window.webkit`. */
const mediaScript = `(() => { const handler = window.webkit.messageHandlers.barkMedia; (${installMedia.toString()})()((channel, payload) => handler.postMessage({ channel, payload })) })()`

/** The system's WebKit, whose version is the engine's: pages are drawn by the one macOS carries. */
const WEBKIT_INFO = "/System/Library/Frameworks/WebKit.framework/Versions/A/Resources/Info.plist"

/** The build of WebKit an `Info.plist` names (`CFBundleVersion`), or none when it names none. */
export const webKitBuild = (plist: string): string | undefined =>
	/<key>CFBundleVersion<\/key>\s*<string>([^<]{1,64})<\/string>/.exec(plist)?.[1]

/** What the pages and the shell run on, for diagnostics: the system's WebKit, where it can be read, and Node. */
const runtimeVersions = (): Readonly<Record<string, string>> => {
	let webkit: string | undefined
	try {
		webkit = webKitBuild(readFileSync(WEBKIT_INFO, "utf8"))
	} catch {
		// Off macOS, or a system that keeps it elsewhere: the version is not known.
	}
	return { ...(webkit !== undefined && { webkit }), node: process.versions.node }
}

/** How many of the child's last lines on stderr are kept, to say what it was doing when it went. */
const KEPT_STDERR = 20

/**
 * One local child, one ordered command pipe. Request ids are separate from page identities. The child is
 * the scope's: as the scope closes its stdin ends, which the native run loop exits on, the scope waits
 * for it to go, and its readers close.
 */
export const webKit = (executable: string, assets: string, handleLine?: (line: string) => boolean) =>
	Effect.gen(function* () {
		const gone = yield* Deferred.make<ProcessExit>()
		// Let the parent handle terminal signals and close stdin. The native run loop exits on EOF.
		const child = yield* Effect.acquireRelease(
			Effect.sync(() =>
				spawn(executable, [assets], { detached: true, stdio: ["pipe", "pipe", "pipe"] }),
			),
			(child) =>
				Effect.andThen(
					Effect.sync(() => child.stdin.end()),
					Deferred.await(gone),
				),
		)
		const lines = (input: NodeJS.ReadableStream) =>
			Effect.acquireRelease(
				Effect.sync(() => createInterface({ input })),
				(reader) => Effect.sync(() => reader.close()),
			)
		// What the child says on stderr still reaches the terminal, and its last lines are kept.
		const said: string[] = []
		child.stderr.on("data", (chunk: Buffer) => process.stderr.write(chunk))
		;(yield* lines(child.stderr)).on("line", (line) => {
			said.push(line)
			if (said.length > KEPT_STDERR) said.shift()
		})
		const write = (line: string) => {
			if (child.stdin.writable) child.stdin.write(line + "\n")
		}
		const { transport, receive, dispatch, ask } = webKitTransport(write, () => child.stdin.end())
		child.stdin.on("error", transport.quit)
		;(yield* lines(child.stdout)).on("line", (line) => {
			if (!handleLine?.(line)) receive(line)
		})
		const went = (exit: ProcessExit) => {
			transport.quit()
			Deferred.doneUnsafe(gone, Effect.succeed(exit))
		}
		child.once("exit", (code, signal) => went({ code, signal, stderr: [...said] }))
		child.once("error", (error) => {
			console.error(error)
			went({ code: 1, signal: null, stderr: [...said, String(error)] })
		})
		return { transport, exit: Deferred.await(gone), write, dispatch, ask }
	})

/** The standalone child and the embedded WKWebView use the same commands and native events. */
export const webKitTransport = (
	write: (line: string) => void,
	stop: () => void,
	/** The security key this transport's pages share with every other page of the app's. */
	device = securityKeyDevice(),
) => {
	// BOUNDARY: JavaScript evaluation can return any JSON value.
	const pending = new Map<number, (reply: Effect.Effect<unknown, RequestFailed>) => void>()
	const failed = (cause: unknown) => Effect.fail(new RequestFailed({ cause }))
	const listeners = new Set<(event: Event) => void>()
	const readers = new Map<number, ReturnType<typeof securityKeys>>()
	let next = 0
	let stopped = false
	const quit = () => {
		if (stopped) return
		stopped = true
		for (const reader of readers.values()) reader.cancel()
		readers.clear()
		stop()
		for (const resume of pending.values()) resume(failed("WebKit stopped"))
	}
	const dispatch = Event.matchOrElse(
		{
			Result: ({ id, value, error }) =>
				pending.get(id)?.(error === undefined ? Effect.succeed(value) : failed(error)),
		},
		(event) => {
			for (const listener of listeners) listener(event)
		},
	)
	const receive = (line: string) =>
		Option.match(decode(line), {
			onNone: () => console.warn("Invalid WebKit event"),
			onSome: (event) => {
				if (event._tag === "SecurityKey") {
					const { id, serial, origin, request } = event
					const reader = readers.get(id)
					if (reader)
						void reader.request(origin, request).then((value) => {
							if (readers.get(id) === reader)
								write(JSON.stringify({ op: "securityKey", id, serial, value }))
						})
					return
				}
				if (event._tag === "Start" || event._tag === "Commit" || event._tag === "Crash")
					readers.get(event.id)?.cancel()
				if (event._tag === "Failed") {
					const { code, message } = netError(event.message, event.domain, event.code)
					return dispatch({ _tag: "Failed", id: event.id, message, code })
				}
				if (event._tag === "Certificate") {
					const { code, ...asked } = event
					return dispatch({ ...asked, error: certificateError(code) })
				}
				dispatch(event)
			},
		})
	/**
	 * Sends `request` and waits for the native side's answer to it, however long that takes: what it asks
	 * a person (an alert, a file picker) is answered when they answer.
	 */
	// BOUNDARY: the native side's answer is decoded by whoever asked.
	const call = (request: Readonly<Record<string, unknown>>) =>
		Effect.suspend(() => {
			if (stopped) return failed("WebKit stopped")
			const serial = ++next
			return Effect.callback<unknown, RequestFailed>((resume) => {
				// The embedded host can reply during the write.
				pending.set(serial, resume)
				try {
					write(JSON.stringify({ ...request, serial }))
				} catch (cause) {
					resume(failed(cause))
				}
			}).pipe(Effect.ensuring(Effect.sync(() => pending.delete(serial))))
		})
	const transport: Transport = {
		name: "WebKit",
		isolatedWorlds: true,
		runtimeVersions: runtimeVersions(),
		listen: (listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		send: (cmd) => {
			if (stopped) return
			if (cmd.op === "create" && cmd.profile !== null) {
				if (!securityKeysAvailable) return write(JSON.stringify({ ...cmd, mediaScript }))
				readers.set(cmd.id, securityKeys(device))
				return write(JSON.stringify({ ...cmd, keyScript, mediaScript }))
			}
			if (cmd.op === "dispose") {
				readers.get(cmd.id)?.cancel()
				readers.delete(cmd.id)
			}
			write(JSON.stringify(cmd))
		},
		request: (request) =>
			call(request).pipe(
				Effect.timeoutOrElse({
					duration: "15 seconds",
					orElse: () => failed("WebKit request timed out"),
				}),
			),
		quit,
		// Agent control drives a page through what WebKit has (`devtools.ts`, `Agent.swift`).
		drive: webKitDevTools,
	}
	return { transport, receive, dispatch, ask: call }
}
