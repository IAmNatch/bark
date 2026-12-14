import { constVoid } from "effect/Function"
import type { EngineHooks } from "./platform.ts"
import { Effect, Option, Schema } from "effect"
import {
	type Command,
	Event,
	PAGE_CHANNELS,
	RequestFailed,
	type PageTransportDefinition,
} from "./transport.ts"

type PageEvent = Extract<Event, { _tag: "Start" | "Commit" | "Crash" | "Failed" | "Certificate" }>
type PageCapabilities = Pick<
	PageTransportDefinition,
	"name" | "isolatedWorlds" | "features" | "keepsPages" | "drive"
>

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

// A shared native process still has distinct recipients for UI state and page events.
const eventBus = () => {
	const listeners = new Set<(event: Event) => void>()
	return {
		listen: (listener: (event: Event) => void) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		dispatch: (event: Event) => {
			for (const listener of listeners) listener(event)
		},
	}
}

export const nativeTransport = (engine: NativeEngine, write: (line: string) => void, stop: () => void) => {
	const { connect, hooks: _hooks, ...capabilities } = engine
	const pages = connect?.(write)
	// BOUNDARY: JavaScript evaluation can return any JSON value.
	const pending = new Map<number, (reply: Effect.Effect<unknown, RequestFailed>) => void>()
	const failed = (cause: unknown) => Effect.fail(new RequestFailed({ cause }))
	const pageEvents = eventBus()
	const chromeEvents = eventBus()
	let next = 0
	let stopped = false
	const quit = () => {
		if (stopped) return
		stopped = true
		pages?.close?.()
		stop()
		for (const resume of pending.values()) resume(failed(engine.name + " stopped"))
	}
	const translate = (event: PageEvent) => pageEvents.dispatch(pages?.translate?.(event) ?? event)
	const route = Event.matchOrElse(
		{
			Result: ({ id, error, value }) =>
				pending.get(id)?.(error === undefined ? Effect.succeed(value) : failed(error)),
			Key: chromeEvents.dispatch,
			Size: chromeEvents.dispatch,
			FullScreen: chromeEvents.dispatch,
			Maximized: chromeEvents.dispatch,
			Minimized: chromeEvents.dispatch,
			Resigned: chromeEvents.dispatch,
			Shortcut: chromeEvents.dispatch,
			Close: (event) => {
				// The native protocol uses Close for both pages and windows. IDs never overlap.
				chromeEvents.dispatch(event)
				pageEvents.dispatch(event)
			},
			// Only the in-process UI may publish commands or fetch privileged profile resources.
			Message: (event) => {
				if (PAGE_CHANNELS.has(event.channel)) pageEvents.dispatch(event)
			},
			Resource: constVoid,
			Start: translate,
			Commit: translate,
			Crash: translate,
			Failed: translate,
			Certificate: translate,
		},
		pageEvents.dispatch,
	)
	const receive = (line: string) => {
		if (stopped) return
		const decoded = decode(line)
		if (Option.isNone(decoded)) {
			if (!pages?.extra?.(line)) console.warn("Invalid native event")
			return
		}
		route(decoded.value)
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
	const transport: PageTransportDefinition = {
		...capabilities,
		listen: pageEvents.listen,
		send: (cmd: Command) => {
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
	return { transport, receive, chromeEvents, ask: call }
}
