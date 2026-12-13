import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { Effect, Option, Schema } from "effect"
import { HostExited, ProtocolError } from "@bark/engine"
import { EngineId } from "@bark/protocol"
import { Event, RequestFailed, type Transport } from "../portable/transport.ts"

const WEBKIT = EngineId.make("WebKit")

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Event))

/** One local child, one ordered command pipe. Request ids are separate from page identities. */
export const webKit = (executable: string, assets: string) => {
	// Let the parent handle terminal signals and close stdin. The native run loop exits on EOF.
	const child = spawn(executable, [assets], { detached: true, stdio: ["pipe", "pipe", "inherit"] })
	const { transport, receive, quit } = webKitTransport(
		(line) => child.stdin.write(line + "\n"),
		() => child.stdin.end(),
	)
	child.stdin.on("error", () => quit(new HostExited({ engine: WEBKIT, code: undefined })))
	createInterface({ input: child.stdout }).on("line", receive)
	const exited = new Promise<number>((resolve) => {
		child.once("exit", (code) => {
			quit(new HostExited({ engine: WEBKIT, code: code ?? undefined }))
			resolve(code ?? 1)
		})
		child.once("error", (error) => {
			console.error(error)
			quit(new HostExited({ engine: WEBKIT, code: undefined }))
			resolve(1)
		})
	})
	return { transport, exited }
}

/**
 * The standalone child and the embedded WKWebView use the same commands and native events, as does any other
 * host on the portable protocol (Ladybird's), which names its own engine.
 */
export const webKitTransport = (
	write: (line: string) => void,
	stop: () => void,
	identity: { readonly engine: EngineId; readonly isolatedWorlds: boolean } = {
		engine: WEBKIT,
		isolatedWorlds: true,
	},
) => {
	const { engine } = identity
	// BOUNDARY: JavaScript evaluation can return any JSON value.
	const pending = new Map<number, (reply: Effect.Effect<unknown, RequestFailed>) => void>()
	const failed = (cause: unknown) => Effect.fail(new RequestFailed({ cause }))
	const listeners = new Set<(event: Event) => void>()
	const stopListeners = new Set<() => void>()
	let next = 0
	/** Why the host stopped, once it has: quit on purpose, or gone (`HostExited`). */
	let stopped: HostExited | undefined
	const quit = (why = new HostExited({ engine, code: 0 })) => {
		if (stopped !== undefined) return
		stopped = why
		stop()
		for (const resume of pending.values()) resume(failed(why))
		for (const listener of stopListeners) listener()
		stopListeners.clear()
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
			onNone: () => console.warn(new ProtocolError({ engine, message: "Invalid event" })),
			onSome: dispatch,
		})
	const transport: Transport = {
		name: engine,
		isolatedWorlds: identity.isolatedWorlds,
		listen: (listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		send: (cmd) => {
			if (stopped === undefined) write(JSON.stringify(cmd))
		},
		request: (request) =>
			Effect.suspend(() => {
				if (stopped !== undefined) return failed(stopped)
				const serial = ++next
				return Effect.callback<unknown, RequestFailed>((resume) => {
					// The embedded host can reply during the write.
					pending.set(serial, resume)
					try {
						write(JSON.stringify({ ...request, serial }))
					} catch (cause) {
						resume(failed(cause))
					}
				}).pipe(
					Effect.timeoutOrElse({
						duration: "15 seconds",
						orElse: () => failed(new ProtocolError({ engine, message: "Request timed out" })),
					}),
					Effect.ensuring(Effect.sync(() => pending.delete(serial))),
				)
			}),
		quit: () => quit(),
		isStopped: () => stopped !== undefined,
		onStop: (listener) => {
			if (stopped !== undefined) {
				listener()
				return () => {}
			}
			stopListeners.add(listener)
			return () => {
				stopListeners.delete(listener)
			}
		},
	}
	return { transport, receive, quit }
}
