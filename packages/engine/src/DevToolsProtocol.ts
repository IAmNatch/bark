/**
 * The DevTools protocol commands Bark sends a page (`DevTools.send`), by name: exactly the ones agent
 * control and the engine checks use, each with the parameters it takes and the answer it gives. Chromium
 * passes them through as its protocol has them (`chromium/devtools.ts`), and decodes each answer with
 * `answer` below; WebKit does each with what it has (`webkit/devtools.ts`), in a table of every command
 * here, so one added here that WebKit does not do is a type error there until it does it or says it
 * cannot.
 *
 * A command whose answer nobody reads has none (`answer: null`): it is sent for what it does, and gives
 * nothing back. The events the protocol sends back that agent control reads are in `DevToolsEvents`.
 */
import { Effect, Option, Schema } from "effect"

/** A rectangle of the page, in CSS pixels, drawn at `scale`. */
export interface DevToolsClip {
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
	readonly scale?: number
}

/** The answer `Runtime.evaluate` gives: what the expression gave, or the exception it threw. */
const Evaluated = Schema.Struct({
	result: Schema.Struct({
		objectId: Schema.optional(Schema.String),
		// BOUNDARY: what the page's script gave, which its caller decodes.
		value: Schema.optional(Schema.Unknown),
	}),
	exceptionDetails: Schema.optional(
		Schema.Struct({
			text: Schema.String,
			exception: Schema.optional(Schema.Struct({ description: Schema.optional(Schema.String) })),
		}),
	),
})

/** A command that takes no parameters. */
type None = Readonly<Record<string, never>>

/** What each command takes. */
export interface DevToolsParamsMap {
	readonly "Page.enable": None
	readonly "Page.getFrameTree": None
	readonly "Page.createIsolatedWorld": { readonly frameId: string; readonly worldName?: string }
	readonly "Page.getLayoutMetrics": None
	readonly "Page.captureScreenshot": {
		readonly format?: "png" | "jpeg" | "webp"
		readonly quality?: number | undefined
		readonly clip?: DevToolsClip
		readonly captureBeyondViewport?: boolean
		readonly optimizeForSpeed?: boolean
	}
	readonly "Page.handleJavaScriptDialog": { readonly accept: boolean; readonly promptText?: string }
	readonly "Page.setDocumentContent": { readonly frameId: string; readonly html: string }
	readonly "Runtime.evaluate": {
		readonly expression: string
		readonly contextId?: number
		readonly returnByValue?: boolean
		readonly awaitPromise?: boolean
	}
	readonly "Runtime.releaseObject": { readonly objectId: string }
	readonly "DOM.describeNode": { readonly objectId: string }
	readonly "DOM.setFileInputFiles": { readonly objectId: string; readonly files: ReadonlyArray<string> }
	readonly "Input.dispatchMouseEvent": {
		readonly type: "mouseMoved" | "mousePressed" | "mouseReleased" | "mouseWheel"
		readonly x: number
		readonly y: number
		readonly button?: "left" | "right" | "middle"
		readonly clickCount?: number
		readonly deltaX?: number
		readonly deltaY?: number
		readonly modifiers?: number
	}
	readonly "Input.dispatchKeyEvent": {
		readonly type: "keyDown" | "rawKeyDown" | "keyUp"
		readonly key?: string
		readonly code?: string
		readonly text?: string | undefined
		readonly windowsVirtualKeyCode?: number
		readonly modifiers?: number
		readonly commands?: ReadonlyArray<string> | undefined
	}
	readonly "Input.insertText": { readonly text: string }
	readonly "Emulation.setDeviceMetricsOverride": {
		readonly width: number
		readonly height: number
		readonly deviceScaleFactor: number
		readonly mobile: boolean
	}
	readonly "Emulation.setUserAgentOverride": { readonly userAgent: string }
	readonly "Emulation.setTouchEmulationEnabled": {
		readonly enabled: boolean
		readonly maxTouchPoints?: number
	}
	readonly "Emulation.setScrollbarsHidden": { readonly hidden: boolean }
	readonly "Emulation.setFocusEmulationEnabled": { readonly enabled: boolean }
	readonly "Emulation.setDefaultBackgroundColorOverride": {
		readonly color?: { readonly r: number; readonly g: number; readonly b: number; readonly a?: number }
	}
	readonly "Target.setAutoAttach": {
		readonly autoAttach: boolean
		readonly waitForDebuggerOnStart: boolean
		readonly flatten: boolean
		readonly filter?: ReadonlyArray<{ readonly type: string; readonly exclude: boolean }>
	}
}
export type DevToolsMethod = keyof DevToolsParamsMap

/** Each command's answer, decoded with this; `null` for one whose answer nobody reads. */
export const DevToolsAnswers = {
	"Page.enable": null,
	"Page.getFrameTree": Schema.Struct({
		frameTree: Schema.Struct({ frame: Schema.Struct({ id: Schema.String }) }),
	}),
	"Page.createIsolatedWorld": Schema.Struct({ executionContextId: Schema.Int }),
	"Page.getLayoutMetrics": Schema.Struct({
		cssContentSize: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
		cssVisualViewport: Schema.Struct({ clientWidth: Schema.Finite, clientHeight: Schema.Finite }),
	}),
	"Page.captureScreenshot": Schema.Struct({ data: Schema.String }),
	"Page.handleJavaScriptDialog": null,
	"Page.setDocumentContent": null,
	"Runtime.evaluate": Evaluated,
	"Runtime.releaseObject": null,
	"DOM.describeNode": Schema.Struct({ node: Schema.Struct({ frameId: Schema.optional(Schema.String) }) }),
	"DOM.setFileInputFiles": null,
	"Input.dispatchMouseEvent": null,
	"Input.dispatchKeyEvent": null,
	"Input.insertText": null,
	"Emulation.setDeviceMetricsOverride": null,
	"Emulation.setUserAgentOverride": null,
	"Emulation.setTouchEmulationEnabled": null,
	"Emulation.setScrollbarsHidden": null,
	"Emulation.setFocusEmulationEnabled": null,
	"Emulation.setDefaultBackgroundColorOverride": null,
	"Target.setAutoAttach": null,
} as const satisfies { readonly [M in DevToolsMethod]: Schema.Decoder<unknown> | null }
type DevToolsAnswers = typeof DevToolsAnswers

/** What `method` takes. */
export type DevToolsParams<M extends DevToolsMethod> = DevToolsParamsMap[M]
/** What `method` answers: nothing for a command whose answer nobody reads. */
export type DevToolsResult<M extends DevToolsMethod> =
	DevToolsAnswers[M] extends Schema.Decoder<infer A> ? A : void

/**
 * BOUNDARY: decodes what the engine answered `method` with: nothing for a command whose answer nobody
 * reads, whatever it was.
 */
export const decodeDevToolsAnswer = <M extends DevToolsMethod>(
	method: M,
	raw: unknown,
): Effect.Effect<DevToolsResult<M>, Schema.SchemaError> => {
	const answer: Schema.Decoder<unknown> | null = DevToolsAnswers[method]
	// SAFETY: `DevToolsResult<M>` is what `DevToolsAnswers[M]` decodes to, or void where it is null; the
	// compiler cannot follow the indexed access through the generic `M`.
	return (answer === null ? Effect.void : Schema.decodeUnknownEffect(answer)(raw)) as Effect.Effect<
		DevToolsResult<M>,
		Schema.SchemaError
	>
}

/** The events of the protocol agent control reads (`DevToolsEvent.Message`), by name. */
export const DevToolsEvents = {
	"Target.attachedToTarget": Schema.Struct({
		sessionId: Schema.String,
		targetInfo: Schema.Struct({ targetId: Schema.String, type: Schema.String }),
	}),
	"Target.detachedFromTarget": Schema.Struct({ sessionId: Schema.String }),
	"Page.javascriptDialogOpening": Schema.Struct({ type: Schema.String, message: Schema.String }),
	"Page.javascriptDialogClosed": Schema.Struct({}),
}
export type DevToolsEvents = typeof DevToolsEvents
export type DevToolsEventName = keyof DevToolsEvents

/**
 * BOUNDARY: an event's parameters, as the protocol sent them: decoded when it is the event named, and
 * none when it is another, or is not what that event says.
 */
export const devToolsEvent = <N extends DevToolsEventName>(
	name: N,
	message: { readonly method: string; readonly params: unknown },
): Option.Option<DevToolsEvents[N]["Type"]> =>
	message.method === name ? Schema.decodeUnknownOption(DevToolsEvents[name])(message.params) : Option.none()
