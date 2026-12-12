import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { Effect, Option, Schema } from "effect"
import { Event, RequestFailed, type Transport } from "../portable/transport.ts"

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Event))

/** One local child, one ordered command pipe. Request ids are separate from page identities. */
export const webKit = (executable: string, assets: string) => {
	// Let the parent handle terminal signals and close stdin. The native run loop exits on EOF.
	const child = spawn(executable, [assets], { detached: true, stdio: ["pipe", "pipe", "inherit"] })
	const { transport, receive } = webKitTransport(
		(line) => child.stdin.write(line + "\n"),
		() => child.stdin.end(),
	)
	child.stdin.on("error", transport.quit)
	createInterface({ input: child.stdout }).on("line", receive)
	const exited = new Promise<number>((resolve) => {
		child.once("exit", (code) => {
			transport.quit()
			resolve(code ?? 1)
		})
		child.once("error", (error) => {
			console.error(error)
			transport.quit()
			resolve(1)
		})
	})
	return { transport, exited }
}

/** The standalone child and the embedded WKWebView use the same commands and native events. */
export const webKitTransport = (write: (line: string) => void, stop: () => void) => {
	// BOUNDARY: JavaScript evaluation can return any JSON value.
	const pending = new Map<number, (reply: Effect.Effect<unknown, RequestFailed>) => void>()
	const failed = (cause: unknown) => Effect.fail(new RequestFailed({ cause }))
	const listeners = new Set<(event: Event) => void>()
	let next = 0
	let stopped = false
	const quit = () => {
		if (stopped) return
		stopped = true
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
			onSome: dispatch,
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
			if (!stopped) write(JSON.stringify(cmd))
		},
		request: (request) =>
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
				}).pipe(
					Effect.timeoutOrElse({
						duration: "15 seconds",
						orElse: () => failed("WebKit request timed out"),
					}),
					Effect.ensuring(Effect.sync(() => pending.delete(serial))),
				)
			}),
		quit,
	}
	return { transport, receive }
}
