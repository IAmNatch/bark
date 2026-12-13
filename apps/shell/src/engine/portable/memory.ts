import { Channel } from "@bark/protocol/channels"
import type { CookieDetails } from "@bark/engine"
import { Effect } from "effect"
import { cookieKey } from "../cookies.ts"
import { type Command, type Event, RequestFailed, type Transport } from "./transport.ts"

/** Deterministic peer of the portable host. No DOM, network, or native processes. */
export const memoryEngine = () => {
	const commands: Command[] = []
	const listeners = new Set<(event: Event) => void>()
	const live = new Set<number>()
	/** Each profile's cookies, as a native store would keep them. */
	const jars = new Map<string, Array<CookieDetails>>()
	let delayed = false
	let stopped = false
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
			const { id } = command
			if (command.op === "create") {
				live.add(id)
				if (!delayed) emit({ _tag: "Ready", id })
			}
			if (command.op === "dispose") live.delete(id)
			if (command.op === "navigate" || command.op === "ui") {
				const url = command.url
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
			if (request.op === "deleteCookies") {
				const removed = new Set(request.cookies.map(cookieKey))
				jars.set(
					request.profile,
					(jars.get(request.profile) ?? []).filter((each) => !removed.has(cookieKey(each))),
				)
			}
			return Effect.succeed(null)
		},
		quit: () => {
			stopped = true
			live.clear()
		},
		isStopped: () => stopped,
		onStop: () => () => {},
	}
	return {
		transport,
		commands,
		jars,
		emit,
		live,
		delayViews: () => {
			delayed = true
		},
	}
}
