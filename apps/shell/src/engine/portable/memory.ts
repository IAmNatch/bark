import { Channel } from "@bark/protocol/channels"
import type { CookieDetails } from "@bark/engine"
import { Effect } from "effect"
import { cookieKey } from "../cookies.ts"
import { type Command, type Event, RequestFailed, type Transport } from "./transport.ts"

/** Deterministic peer of the portable host. No DOM, network, or native processes. */
export const memoryEngine = () => {
	const commands: Command[] = []
	const messages = new Set<(command: Extract<Command, { op: "message" }>) => void>()
	const listeners = new Set<(event: Event) => void>()
	const live = new Set<number>()
	/** Each profile's cookies, as a native store would keep them. */
	const jars = new Map<string, Array<CookieDetails>>()
	let delayed = false
	const emit = (event: Event) => {
		for (const listener of listeners) listener(event)
	}
	const transport: Transport = {
		name: "Memory",
		isolatedWorlds: false,
		listen: (listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		send: (command) => {
			commands.push(command)
			if (command.op === "message") for (const receive of messages) receive(command)
			const { id } = command
			if (command.op === "create") {
				live.add(id)
				if (!delayed) emit({ _tag: "Ready", id })
			}
			if (command.op === "dispose") live.delete(id)
			if (command.op === "navigate" || command.op === "ui") {
				const url =
					command.op === "ui"
						? "bark-ui://app/index.html?" + new URLSearchParams(command.query)
						: command.url
				queueMicrotask(() => {
					if (!live.has(id)) return
					emit({ _tag: "Start", id })
					emit({ _tag: "Commit", id, url })
					emit({ _tag: "Title", id, title: new URL(url).hostname || url })
					if (command.op === "ui")
						emit({ _tag: "Message", id, channel: Channel.ready, payload: null })
					emit({ _tag: "Finish", id })
				})
			}
		},
		request: (request) => {
			if (request.op === "script")
				return Effect.fail(new RequestFailed({ cause: "No JavaScript runtime in the memory engine" }))
			if (request.op === "cookies") return Effect.succeed(jars.get(request.profile) ?? [])
			if (request.op === "setCookies") {
				const replaced = new Set(request.cookies.map(cookieKey))
				const jar = (jars.get(request.profile) ?? []).filter((each) => !replaced.has(cookieKey(each)))
				jars.set(request.profile, [...jar, ...request.cookies])
			}
			return Effect.succeed(null)
		},
		// Only dispose removes a page. Quitting must not mask leaked views.
		quit: () => {},
	}
	return {
		transport,
		subscriberCount: () => messages.size + listeners.size,
		// BOUNDARY: forward raw IPC payloads to ShellBridge for protocol decoding.
		onMessage: (id: number, channel: string, receive: (payload: unknown) => void) => {
			const listener = (command: Extract<Command, { op: "message" }>) => {
				if (command.id === id && command.channel === channel) receive(command.payload)
			}
			messages.add(listener)
			return () => {
				messages.delete(listener)
			}
		},
		commands,
		jars,
		emit,
		live,
		delayViews: () => {
			delayed = true
		},
	}
}
