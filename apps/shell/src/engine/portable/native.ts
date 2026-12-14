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

/**
 * An engine whose pages share another's native line. Every line its native side says names it
 * (`engine: tag`), and every command and request sent to it names it too, with its `fields` (the folder
 * its data is in, say), so neither engine hears the other's events, answers or downloads.
 */
export interface TaggedEngine {
	readonly tag: string
	readonly engine: NativeEngine
}

const parse = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const decode = Schema.decodeUnknownOption(Event)
const tagOf = Schema.decodeUnknownOption(Schema.Struct({ engine: Schema.String }))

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

/**
 * One native process's line: `engine`'s pages, the host's windows and UI, and the pages of the engine
 * `beside` it when there is one, told apart by the tag its lines carry. A request of either engine's, or of
 * the host's, is answered by serial from one table, and only by a line of the one that asked.
 */
export const nativeTransport = (
	engine: NativeEngine,
	write: (line: string) => void,
	stop: () => void,
	beside?: TaggedEngine,
) => {
	const { connect, hooks: _hooks, ...capabilities } = engine
	const pages = connect?.(write)
	const besidePages = beside?.engine.connect?.(write)
	/** Each request waiting for its answer, and the tag of the engine it was sent to (none: the host's line). */
	const pending = new Map<
		number,
		{
			readonly tag: string | undefined
			// BOUNDARY: JavaScript evaluation can return any JSON value.
			readonly resume: (reply: Effect.Effect<unknown, RequestFailed>) => void
		}
	>()
	const failed = (cause: unknown) => Effect.fail(new RequestFailed({ cause }))
	const pageEvents = eventBus()
	const besideEvents = eventBus()
	const chromeEvents = eventBus()
	let next = 0
	let stopped = false
	const quit = () => {
		if (stopped) return
		stopped = true
		pages?.close?.()
		besidePages?.close?.()
		stop()
		for (const { resume } of pending.values()) resume(failed(engine.name + " stopped"))
	}
	/** The answer to request `id`, when the line it came on is of the engine the request was sent to. */
	const answer = (tag: string | undefined, { id, error, value }: Extract<Event, { _tag: "Result" }>) => {
		const asked = pending.get(id)
		if (asked !== undefined && asked.tag === tag)
			asked.resume(error === undefined ? Effect.succeed(value) : failed(error))
	}
	const translate = (event: PageEvent) => pageEvents.dispatch(pages?.translate?.(event) ?? event)
	const route = Event.matchOrElse(
		{
			Result: (event) => answer(undefined, event),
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
	const besideTranslate = (event: PageEvent) =>
		besideEvents.dispatch(besidePages?.translate?.(event) ?? event)
	/**
	 * A line of the engine beside: its answers, and its pages' events. It never speaks for a window or the
	 * UI, and never asks for a profile's resources.
	 */
	const besideRoute = Event.matchOrElse(
		{
			Result: (event) => answer(beside?.tag, event),
			Key: constVoid,
			Size: constVoid,
			FullScreen: constVoid,
			Maximized: constVoid,
			Minimized: constVoid,
			Resigned: constVoid,
			Shortcut: constVoid,
			Resource: constVoid,
			Message: (event) => {
				if (PAGE_CHANNELS.has(event.channel)) besideEvents.dispatch(event)
			},
			Start: besideTranslate,
			Commit: besideTranslate,
			Crash: besideTranslate,
			Failed: besideTranslate,
			Certificate: besideTranslate,
		},
		besideEvents.dispatch,
	)
	const receive = (line: string) => {
		if (stopped) return
		const value = Option.getOrUndefined(parse(line))
		const tag = Option.getOrUndefined(tagOf(value))?.engine
		const decoded = decode(value)
		if (tag !== undefined) {
			// A line that names an engine is that engine's, or nobody's.
			if (tag !== beside?.tag) console.warn("A native line of an engine that is not here: " + tag)
			else if (Option.isSome(decoded)) besideRoute(decoded.value)
			else if (!besidePages?.extra?.(line)) console.warn("Invalid " + beside.engine.name + " event")
			return
		}
		if (Option.isNone(decoded)) {
			if (!pages?.extra?.(line)) console.warn("Invalid native event")
			return
		}
		route(decoded.value)
	}
	/**
	 * Sends `request` and waits for the answer to it, however long that takes: what it asks a person (an
	 * alert, a file picker) is answered when they answer. Only a line of the engine `tag` names answers a
	 * request sent to it, and only an untagged line one of the host's own.
	 */
	// BOUNDARY: the native side's answer is decoded by whoever asked.
	const callAs = (tag: string | undefined, request: Readonly<Record<string, unknown>>) =>
		Effect.suspend(() => {
			if (stopped) return failed(engine.name + " stopped")
			const serial = ++next
			return Effect.callback<unknown, RequestFailed>((resume) => {
				// The embedded host can reply during the write.
				pending.set(serial, { tag, resume })
				try {
					write(JSON.stringify({ ...request, serial }))
				} catch (cause) {
					resume(failed(cause))
				}
			}).pipe(Effect.ensuring(Effect.sync(() => pending.delete(serial))))
		})
	const call = (request: Readonly<Record<string, unknown>>) => callAs(undefined, request)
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
	/**
	 * The pages of the engine beside, as a line of their own: everything sent on it names the engine and
	 * carries `fields`, and it hears only lines that name the engine. Quitting it leaves the process to the
	 * host's line. None without an engine beside.
	 */
	const besideTransport = (
		fields: Readonly<Record<string, string>>,
	): PageTransportDefinition | undefined => {
		if (beside === undefined) return undefined
		const { connect: _connect, hooks: _besideHooks, ...besideCapabilities } = beside.engine
		const named = { ...fields, engine: beside.tag }
		return {
			...besideCapabilities,
			listen: besideEvents.listen,
			send: (cmd: Command) => {
				if (stopped) return
				if (cmd.op === "create") {
					const created = besidePages?.create?.(cmd.id)
					if (created) return write(JSON.stringify({ ...created, ...cmd, ...named }))
				}
				if (cmd.op === "dispose") besidePages?.dispose?.(cmd.id)
				write(JSON.stringify({ ...cmd, ...named }))
			},
			request: (request) =>
				callAs(beside.tag, { ...request, ...named }).pipe(
					Effect.timeoutOrElse({
						duration: "15 seconds",
						orElse: () => failed(beside.engine.name + " request timed out"),
					}),
				),
			quit: constVoid,
		}
	}
	return { transport, receive, chromeEvents, ask: call, beside: besideTransport }
}
