import type { EngineHooks } from "./platform.ts"
import { Effect, Option, Schema } from "effect"
import { Event, PAGE_CHANNELS, RequestFailed, type Transport } from "./transport.ts"

type PageEvent = Extract<Event, { _tag: "Start" | "Commit" | "Crash" | "Failed" | "Certificate" }>
type PageCapabilities = Pick<Transport, "name" | "isolatedWorlds" | "features" | "keepsPages" | "drive">

/** A page adapter can extend creation and translate engine events. The host owns the pipe,
 * request IDs, desktop dialogs and trusted UI messages. Each launch gets fresh adapter state.
 */
export interface NativeEngine extends PageCapabilities {
	readonly hooks?: EngineHooks
	readonly connect?: (write: (line: string) => void) => {
		readonly create?: (id: number) => Readonly<Record<string, string>> | undefined
		readonly dispose?: (id: number) => void
		readonly close?: () => void
		readonly extra?: (line: string) => boolean
		readonly translate?: (event: PageEvent) => PageEvent
	}
}

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Event))

export const nativeTransport = (engine: NativeEngine, write: (line: string) => void, stop: () => void) => {
	const { connect, hooks: _hooks, ...capabilities } = engine
	const pages = connect?.(write)
	// BOUNDARY: JavaScript evaluation can return any JSON value.
	const pending = new Map<number, (reply: Effect.Effect<unknown, RequestFailed>) => void>()
	const failed = (cause: unknown) => Effect.fail(new RequestFailed({ cause }))
	const listeners = new Set<(event: Event) => void>()
	let next = 0
	let stopped = false
	const quit = () => {
		if (stopped) return
		stopped = true
		pages?.close?.()
		stop()
		for (const resume of pending.values()) resume(failed(engine.name + " stopped"))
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
	const receive = (line: string) => {
		if (stopped) return
		const decoded = decode(line)
		if (Option.isNone(decoded)) {
			if (!pages?.extra?.(line)) console.warn("Invalid native event")
			return
		}
		const event = decoded.value
		switch (event._tag) {
			// Only the in-process UI may publish commands or fetch privileged profile resources.
			case "Message":
				if (PAGE_CHANNELS.has(event.channel)) dispatch(event)
				return
			case "Resource":
				return
			case "Start":
			case "Commit":
			case "Crash":
			case "Failed":
			case "Certificate":
				return dispatch(pages?.translate?.(event) ?? event)
			default:
				dispatch(event)
		}
	}
	/**
	 * Sends `request` and waits for the native side's answer to it, however long that takes: what it asks
	 * a person (an alert, a file picker) is answered when they answer.
	 */
	// BOUNDARY: the native side's answer is decoded by whoever asked.
	const call = (request: Readonly<Record<string, unknown>>) =>
		Effect.suspend(() => {
			if (stopped) return failed(engine.name + " stopped")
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
		...capabilities,
		listen: (listener) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		send: (cmd) => {
			if (stopped) return
			// In-process documents and their state never cross the page pipe.
			if (cmd.op === "createUi" || cmd.op === "ui" || cmd.op === "message" || cmd.op === "resource")
				return
			if (cmd.op === "create") {
				const fields = pages?.create?.(cmd.id)
				if (fields) return write(JSON.stringify({ ...fields, ...cmd }))
			}
			if (cmd.op === "dispose") pages?.dispose?.(cmd.id)
			write(JSON.stringify(cmd))
		},
		request: (request) =>
			call(request).pipe(
				Effect.timeoutOrElse({
					duration: "15 seconds",
					orElse: () => failed(engine.name + " request timed out"),
				}),
			),
		quit,
	}
	return { transport, receive, dispatch, ask: call }
}
