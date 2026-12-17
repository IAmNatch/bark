/**
 * The DevTools protocol over WebKit: what agent control (`control/pages.ts`, `control/devices.ts`,
 * `control/shot/render.ts`) sends a page, as Chromium's protocol names it, done with what WebKit has
 * (`Agent.swift`), one request per row of the table in `docs/rune-extensions-and-agents.md`.
 *
 * - Scripts run in a `WKContentWorld` of Bark's own, in the frame they are for: "0" is the main frame,
 *   and "0/2/1" the second frame in the third frame in it, in the order `window.frames` has them, which
 *   reaches frames of other origins and processes too. An isolated world's context is its frame's.
 * - An object a script keeps (`returnByValue: false`) is held in that world's `__barkObjects`, by an id
 *   that says its frame.
 * - Pictures are `takeSnapshot`s; input is `NSEvent`s sent to the view, and text an input method's.
 * - Dialogs wait for the agent while it drives the page (`watch`); a file input's panel is given the
 *   files the agent staged for it.
 * - A device is an offscreen page's size, pixel ratio and user agent, with touch and scrollbars said in
 *   the page, since WebKit has no touch emulation.
 *
 * Every command Bark sends (`DevToolsProtocol.ts`) has a row in `commands`, or is said there to be
 * `Unsupported`: one added to the protocol without either is a type error here. What WebKit has no
 * equivalent for fails as `DevToolsFailed`, naming it, rather than waiting forever.
 */
import { Effect, Fiber, Schema } from "effect"
import {
	type DevTools,
	DevToolsEvent,
	DevToolsFailed,
	type DevToolsMethod,
	type DevToolsParams,
	type DevToolsResult,
} from "@bark/engine"
import {
	type AgentFields,
	type Event,
	events,
	type PageDriver,
	type RequestFailed,
} from "../portable/transport.ts"

/** The main frame's id, which a frame's own starts with. */
const MAIN = "0"

/** What a script that threw says (`Agent.swift`), apart from WebKit failing to run it at all. */
const THREW = "exception: "

/** How WebKit does one command of the protocol, given its parameters. */
type Command<M extends DevToolsMethod> = (
	method: M,
	params: DevToolsParams<M>,
) => Effect.Effect<DevToolsResult<M>, DevToolsFailed>
/** A command WebKit has no equivalent of: it fails, naming it. */
const Unsupported = "Unsupported"
/** How WebKit does each command of the protocol, or that it cannot. */
type Commands = { readonly [M in DevToolsMethod]: Command<M> | typeof Unsupported }

/** What the page script says of the viewport (`VIEWPORT`). */
const Viewport = Schema.Struct({
	width: Schema.Finite,
	height: Schema.Finite,
	contentWidth: Schema.Finite,
	contentHeight: Schema.Finite,
	scrollX: Schema.Finite,
	scrollY: Schema.Finite,
	ratio: Schema.Finite,
})
const VIEWPORT = `const root = document.documentElement
const body = document.body
return {
	width: root.clientWidth || innerWidth,
	height: innerHeight,
	contentWidth: Math.max(root.scrollWidth, body ? body.scrollWidth : 0),
	contentHeight: Math.max(root.scrollHeight, body ? body.scrollHeight : 0),
	scrollX,
	scrollY,
	ratio: devicePixelRatio,
}`

/** Keeps what `value` evaluated to in the world, and gives its key; none for nothing. */
const KEEP = `const kept = (globalThis.__barkObjects ??= new Map())
if (value === null || value === undefined) return null
const key = String((globalThis.__barkNext = (globalThis.__barkNext ?? 0) + 1))
kept.set(key, value)
return key`

/** The index in `window.frames` of the frame the kept element shows, or -1. */
const CHILD_FRAME = `const shown = globalThis.__barkObjects?.get(key)?.contentWindow
if (!shown) return -1
for (let index = 0; index < window.length; index++) if (window[index] === shown) return index
return -1`

/** An expression as a function's body that gives it. */
const giving = (expression: string) => `return (\n${expression.trim().replace(/;+$/, "")}\n)`

/** BOUNDARY: what Bark's own script in the page gave, decoded for `method`. */
const answerOf = <A>(method: string, schema: Schema.Decoder<A>, raw: unknown) =>
	Schema.decodeUnknownEffect(schema)(raw).pipe(
		Effect.mapError(() => new DevToolsFailed({ method, message: "Unexpected answer from the page" })),
	)

/** An object's id: its frame and its key in that frame's world. */
const objectIdOf = (frame: string, key: string) => `${frame}|${key}`
const parseObjectId = (method: string, objectId: string) => {
	const at = objectId.lastIndexOf("|")
	return at < 0
		? Effect.fail(new DevToolsFailed({ method, message: `No object ${objectId}` }))
		: Effect.succeed({ frame: objectId.slice(0, at), key: objectId.slice(at + 1) })
}

/** What WebKit said of a request that failed. */
const messageOf = (error: RequestFailed) =>
	typeof error.cause === "string" ? error.cause : String(error.cause)

export const webKitDevTools = (
	id: number,
	ask: (fields: AgentFields) => Effect.Effect<unknown, RequestFailed>,
	/** Says, without waiting, that the page's dialogs show again. */
	release: () => void,
): PageDriver => {
	const bus = events<DevToolsEvent>()
	let attached = false
	let closed = false
	/** Each frame's isolated world's context, made as asked for. */
	const contexts = new Map<number, string>()
	const contextOf = new Map<string, number>()

	const asked = (method: string, fields: AgentFields) =>
		ask(fields).pipe(
			Effect.mapError((error) => new DevToolsFailed({ method, message: messageOf(error) })),
		)

	/** Runs `body` as a function in the frame's world, with `args` as its variables. */
	const call = (
		method: string,
		frame: string,
		world: "agent" | "page",
		body: string,
		args: Readonly<Record<string, string>> = {},
	) => asked(method, { action: "run", frame, world, code: body, mode: "call", arguments: args })

	const viewport = (method: string) =>
		call(method, MAIN, "agent", VIEWPORT).pipe(Effect.flatMap((raw) => answerOf(method, Viewport, raw)))

	/**
	 * `Runtime.evaluate`: in a frame's isolated world for a context, or in the main frame's page world.
	 * An exception is the protocol's `exceptionDetails`, not a failure. An expression that is statements
	 * (a whole script) is run as a script, which gives what its last statement did.
	 */
	const evaluate: Command<"Runtime.evaluate"> = (method, { expression, contextId, returnByValue }) =>
		Effect.gen(function* () {
			const frame = contextId === undefined ? MAIN : contexts.get(contextId)
			if (frame === undefined)
				return yield* new DevToolsFailed({ method, message: "Cannot find context with specified id" })
			const world = contextId === undefined ? "page" : "agent"
			const byValue = returnByValue ?? false
			const body = byValue
				? giving(expression)
				: `const value = await (\n${expression.trim().replace(/;+$/, "")}\n)\n${KEEP}`
			const ran = yield* call(method, frame, world, body).pipe(
				Effect.catchIf(
					(error) => byValue && error.message.startsWith(`${THREW}SyntaxError`),
					() => asked(method, { action: "run", frame, world, code: expression, mode: "evaluate" }),
				),
				Effect.map((value) => ({ threw: false as const, value })),
				Effect.catchIf(
					(error) => error.message.startsWith(THREW),
					(error) =>
						Effect.succeed({ threw: true as const, text: error.message.slice(THREW.length) }),
				),
			)
			if (ran.threw)
				return {
					result: {},
					exceptionDetails: { text: ran.text, exception: { description: ran.text } },
				}
			const { value } = ran
			if (byValue) return { result: { value } }
			return { result: typeof value === "string" ? { objectId: objectIdOf(frame, value) } : {} }
		})

	/** Each command of the protocol, as WebKit does it, by the protocol's name for it. */
	const commands: Commands = {
		// What Chromium needs turned on, or told to reach frames in other processes, WebKit does already.
		"Page.enable": () => Effect.void,
		"Target.setAutoAttach": () => Effect.void,
		// WebKit runs a page's script whether or not its view has the focus.
		"Emulation.setFocusEmulationEnabled": () => Effect.void,
		"Page.getFrameTree": () => Effect.succeed({ frameTree: { frame: { id: MAIN } } }),
		"Page.createIsolatedWorld": (method, { frameId }) =>
			Effect.gen(function* () {
				// Made by running in it: a frame that has gone fails here.
				if (frameId !== MAIN) yield* call(method, frameId, "agent", "return true")
				const known = contextOf.get(frameId)
				if (known !== undefined) return { executionContextId: known }
				const context = contexts.size + 1
				contexts.set(context, frameId)
				contextOf.set(frameId, context)
				return { executionContextId: context }
			}),
		"Runtime.evaluate": evaluate,
		"Runtime.releaseObject": (method, { objectId }) =>
			Effect.gen(function* () {
				const { frame, key } = yield* parseObjectId(method, objectId)
				yield* call(method, frame, "agent", "globalThis.__barkObjects?.delete(key)", { key }).pipe(
					Effect.ignore,
				)
			}),
		"DOM.describeNode": (method, { objectId }) =>
			Effect.gen(function* () {
				const { frame, key } = yield* parseObjectId(method, objectId)
				const index = yield* call(method, frame, "agent", CHILD_FRAME, { key })
				return {
					node: typeof index === "number" && index >= 0 ? { frameId: `${frame}/${index}` } : {},
				}
			}),
		// The input is clicked, as a person would, and its panel is given the staged files instead of opening.
		"DOM.setFileInputFiles": (method, { objectId, files }) =>
			Effect.gen(function* () {
				const { frame, key } = yield* parseObjectId(method, objectId)
				const taken = yield* asked(method, { action: "files", files }).pipe(
					// Staged before the click, which the page's panel follows.
					Effect.forkChild({ startImmediately: true }),
				)
				yield* call(method, frame, "agent", "globalThis.__barkObjects?.get(key)?.click()", { key })
				yield* Fiber.join(taken)
			}),
		"Page.getLayoutMetrics": (method) =>
			viewport(method).pipe(
				Effect.map((view) => ({
					cssContentSize: { width: view.contentWidth, height: view.contentHeight },
					cssVisualViewport: { clientWidth: view.width, clientHeight: view.height },
				})),
			),
		// Where on the page and how large: the host pictures past what shows (`shot` in `Agent.swift`).
		"Page.captureScreenshot": (method, { format, quality, clip }) =>
			Effect.gen(function* () {
				const data = yield* asked(method, {
					action: "shot",
					clip:
						clip === undefined
							? null
							: { x: clip.x, y: clip.y, width: clip.width, height: clip.height },
					scale: clip?.scale ?? 1,
					format: format ?? "png",
					quality: quality ?? 80,
				})
				if (typeof data !== "string")
					return yield* new DevToolsFailed({ method, message: "WebKit drew no picture" })
				return { data }
			}),
		"Input.dispatchMouseEvent": (method, { type, x, y, button, clickCount, deltaX, deltaY, modifiers }) =>
			asked(method, {
				action: "mouse",
				type,
				x,
				y,
				button,
				clickCount,
				deltaX,
				deltaY,
				modifiers,
			}).pipe(Effect.asVoid),
		"Input.dispatchKeyEvent": (method, { type, key, code, text, modifiers, commands }) =>
			asked(method, { action: "key", type, key, code, text, modifiers, commands }).pipe(Effect.asVoid),
		"Input.insertText": (method, { text }) => asked(method, { action: "text", text }).pipe(Effect.asVoid),
		"Page.handleJavaScriptDialog": (method, { accept, promptText }) =>
			asked(method, { action: "dialog", accept, text: promptText ?? null }).pipe(Effect.asVoid),
		"Emulation.setDeviceMetricsOverride": (method, { width, height, deviceScaleFactor }) =>
			asked(method, { action: "emulate", width, height, scale: deviceScaleFactor }).pipe(Effect.asVoid),
		"Emulation.setUserAgentOverride": (method, { userAgent }) =>
			asked(method, { action: "emulate", userAgent }).pipe(Effect.asVoid),
		"Emulation.setTouchEmulationEnabled": (method, { enabled }) =>
			enabled ? asked(method, { action: "emulate", touch: true }).pipe(Effect.asVoid) : Effect.void,
		"Emulation.setScrollbarsHidden": (method, { hidden }) =>
			hidden
				? asked(method, { action: "emulate", scrollbars: false }).pipe(Effect.asVoid)
				: Effect.void,
		"Emulation.setDefaultBackgroundColorOverride": (method, { color }) =>
			color?.a === 0
				? asked(method, { action: "emulate", transparent: true }).pipe(Effect.asVoid)
				: Effect.void,
		// The document written over the one the page has, as `document.write` does.
		"Page.setDocumentContent": (method, { html }) =>
			call(method, MAIN, "page", "document.open()\ndocument.write(html)\ndocument.close()", {
				html,
			}).pipe(Effect.asVoid),
	}

	const devTools: DevTools = {
		isAttached: () => attached,
		attach: Effect.suspend(() =>
			closed
				? Effect.fail(new DevToolsFailed({ method: "attach", message: "The page closed" }))
				: asked("attach", { action: "watch", value: true }).pipe(
						Effect.tap(() =>
							Effect.sync(() => {
								attached = true
							}),
						),
						Effect.asVoid,
					),
		),
		detach: () => {
			if (!attached) return
			attached = false
			release()
			bus.emit(DevToolsEvent.Detached())
		},
		send: (method, params) =>
			Effect.suspend(() => {
				const command = commands[method]
				if (command === Unsupported)
					return Effect.fail(
						new DevToolsFailed({ method, message: `WebKit has no equivalent of ${method}` }),
					)
				if (closed) return Effect.fail(new DevToolsFailed({ method, message: "The page closed" }))
				return command(method, params)
			}),
		events: bus.stream,
	}

	const message = (method: string, params: unknown) =>
		bus.emit(DevToolsEvent.Message({ method, params, sessionId: undefined }))

	return {
		devTools,
		receive: (event: Event) => {
			if (event._tag === "Dialog")
				message("Page.javascriptDialogOpening", {
					type: event.kind,
					message: event.message,
					defaultPrompt: event.prompt ?? "",
				})
			if (event._tag === "DialogClosed") message("Page.javascriptDialogClosed", {})
		},
		close: () => {
			closed = true
			attached = false
			bus.end(DevToolsEvent.Detached())
		},
	}
}
