import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { Schema, Option } from "effect"
import { Event, type Transport } from "../portable/transport.ts"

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
	const pending = new Map<number, (value: unknown, error?: string) => void>()
	const listeners = new Set<(event: Event) => void>()
	let next = 0
	let stopped = false
	const quit = () => {
		if (stopped) return
		stopped = true
		stop()
		for (const complete of pending.values()) complete(null, "WebKit stopped")
	}
	const receive = (line: string) => {
		const decoded = decode(line)
		if (Option.isNone(decoded)) {
			console.warn("Invalid WebKit event")
			return
		}
		const event = decoded.value
		if (event._tag === "Result") pending.get(event.id)?.(event.value, event.error)
		else for (const listener of listeners) listener(event)
	}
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
		request: (request, signal) =>
			new Promise((resolve, reject) => {
				if (stopped || signal.aborted) {
					reject(new Error("WebKit request cancelled"))
					return
				}
				const serial = ++next
				const cancel = () => complete(null, "WebKit request cancelled")
				// BOUNDARY: The caller decodes the native response for this request.
				const complete = (value: unknown, error?: string) => {
					clearTimeout(timer)
					signal.removeEventListener("abort", cancel)
					pending.delete(serial)
					if (error === undefined) resolve(value)
					else reject(new Error(error))
				}
				const timer = setTimeout(() => complete(null, "WebKit request timed out"), 15000)
				signal.addEventListener("abort", cancel, { once: true })
				pending.set(serial, complete)
				write(JSON.stringify({ ...request, serial }))
			}),
		quit,
	}
	return { transport, receive }
}
