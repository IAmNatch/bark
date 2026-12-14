import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { Effect, Option, Schema } from "effect"
import { securityKeys, securityKeysAvailable } from "../webauthn/host.ts"
import { installSecurityKeys } from "../webauthn/page.ts"
import { Event, RequestFailed, type Transport } from "../portable/transport.ts"
import { certificateError, netError } from "./errors.ts"

const keyRequest = Schema.TaggedStruct("SecurityKey", {
	id: Schema.Int,
	serial: Schema.Int,
	origin: Schema.String,
	request: Schema.String,
})
const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const decode = Schema.decodeUnknownOption(Schema.Union([Event, keyRequest]))
const decodeEvent = Schema.decodeUnknownOption(Event)
/** What a line of Chromium's pages says: every one names the engine (`src/chromium.rs`). */
const fromChromium = Schema.is(Schema.Struct({ engine: Schema.Literal("chromium") }))
/** What Chromium's pages do of what the platform otherwise lacks (`Transport.features`). */
const CHROMIUM_FEATURES = ["DevTools", "SitePermissions", "PictureInPicture"] as const
const keyScript = `(${installSecurityKeys.toString()})()(request => window.webkit.messageHandlers.securityKey.postMessage(request))`

/** How many of the child's last lines on stderr are kept, to say what it was doing when it went. */
const KEPT_STDERR = 20

/** How the child went: its exit code, or the signal that ended it, and the last it said on stderr. */
export interface WebKitExit {
	readonly code: number | null
	readonly signal: NodeJS.Signals | null
	readonly stderr: ReadonlyArray<string>
}

/** One local child, one ordered command pipe. Request ids are separate from page identities. */
export const webKit = (executable: string, assets: string, handleLine?: (line: string) => boolean) => {
	// Let the parent handle terminal signals and close stdin. The native run loop exits on EOF.
	const child = spawn(executable, [assets], { detached: true, stdio: ["pipe", "pipe", "pipe"] })
	// What the child says on stderr still reaches the terminal, and its last lines are kept.
	const said: string[] = []
	child.stderr.on("data", (chunk: Buffer) => process.stderr.write(chunk))
	createInterface({ input: child.stderr }).on("line", (line) => {
		said.push(line)
		if (said.length > KEPT_STDERR) said.shift()
	})
	const write = (line: string) => {
		if (child.stdin.writable) child.stdin.write(line + "\n")
	}
	const { transport, receive, dispatch, ask, chromium } = webKitTransport(write, () => child.stdin.end())
	child.stdin.on("error", transport.quit)
	createInterface({ input: child.stdout }).on("line", (line) => {
		if (!handleLine?.(line)) receive(line)
	})
	const exit = new Promise<WebKitExit>((resolve) => {
		child.once("exit", (code, signal) => {
			transport.quit()
			resolve({ code, signal, stderr: [...said] })
		})
		child.once("error", (error) => {
			console.error(error)
			transport.quit()
			resolve({ code: 1, signal: null, stderr: [...said, String(error)] })
		})
	})
	const exited = exit.then(({ code }) => code ?? 1)
	return { transport, exit, exited, write, dispatch, ask, chromium }
}

/**
 * One native process's pipe, which WebKit's pages, the host's windows and views, and Chromium's pages share.
 * A request's answer finds its asker by serial, whichever sent it. Every line of Chromium's names its engine,
 * and goes to Chromium's channel (`chromium`) alone; every other is WebKit's and the host's (`transport`),
 * where WebKit's own words are put in the browser's (`netError`, `certificateError`). Every command and
 * request sent on Chromium's channel names its engine and the folder its data is in, and the native side
 * gives Chromium nothing else.
 */
export const webKitTransport = (write: (line: string) => void, stop: () => void) => {
	// BOUNDARY: JavaScript evaluation can return any JSON value.
	const pending = new Map<number, (reply: Effect.Effect<unknown, RequestFailed>) => void>()
	const failed = (cause: unknown) => Effect.fail(new RequestFailed({ cause }))
	const listeners = new Set<(event: Event) => void>()
	const chromiumListeners = new Set<(event: Event) => void>()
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
	const fromWebKit = (value: unknown) =>
		Option.match(decode(value), {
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
	const toChromium = (value: unknown) =>
		Option.match(decodeEvent(value), {
			onNone: () => console.warn("Invalid Chromium event"),
			onSome: Event.matchOrElse(
				{
					Result: ({ id, value, error }) =>
						pending.get(id)?.(error === undefined ? Effect.succeed(value) : failed(error)),
				},
				(event) => {
					for (const listener of chromiumListeners) listener(event)
				},
			),
		})
	const receive = (line: string) =>
		Option.match(parse(line), {
			onNone: () => console.warn("Invalid native line"),
			onSome: (value) => (fromChromium(value) ? toChromium(value) : fromWebKit(value)),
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
		listen: (listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		send: (cmd) => {
			if (stopped) return
			if (cmd.op === "create" && cmd.profile !== null && securityKeysAvailable) {
				readers.set(cmd.id, securityKeys())
				return write(JSON.stringify({ ...cmd, keyScript }))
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
	}
	/** Chromium's pages, whose data is in `root`: an engine's channel, which never quits the process. */
	const chromium = (root: string): Transport => ({
		name: "Chromium",
		isolatedWorlds: true,
		keepsPages: false,
		features: CHROMIUM_FEATURES,
		listen: (listener) => {
			chromiumListeners.add(listener)
			return () => {
				chromiumListeners.delete(listener)
			}
		},
		send: (cmd) => {
			if (!stopped) write(JSON.stringify({ ...cmd, engine: "chromium", root }))
		},
		request: (request) =>
			call({ ...request, engine: "chromium", root }).pipe(
				Effect.timeoutOrElse({
					duration: "15 seconds",
					orElse: () => failed("Chromium request timed out"),
				}),
			),
		quit: () => {},
	})
	return { transport, receive, dispatch, ask: call, chromium }
}
