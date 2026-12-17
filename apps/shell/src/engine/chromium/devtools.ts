/**
 * The DevTools protocol of a Chromium page, as agent control (`control/pages.ts`) speaks it: the page's
 * own, which `bark-chromium` passes through to Chromium (`agent` in `apps/shell/native/chromium`), so
 * every command agent control sends is Chromium's, with nothing emulated, as the Electron build's
 * `webContents.debugger` was.
 *
 * - A command is an `agent` request, `protocol`, with its method, its parameters as JSON, and the session
 *   it is for: none for the page's own, or one Chromium gave a frame or a popup (`Target.attachedToTarget`).
 *   Its answer is Chromium's, decoded as the method's (`DevToolsProtocol.ts`), and an error Chromium's
 *   words for it.
 * - Attaching is the request `watch`: from then on the page's protocol events come back on the line
 *   (`Protocol`), each with its session, and its dialogs wait for the agent (`Page.javascriptDialogOpening`,
 *   `Page.handleJavaScriptDialog`) instead of showing. Detaching lets go of both, and undoes what agent
 *   control turned on in the page's session (its frames' sessions, focus emulation), which the browser's
 *   own requests share.
 */
import { Effect } from "effect"
import { decodeDevToolsAnswer, type DevTools, DevToolsEvent, DevToolsFailed } from "@bark/engine"
import {
	type AgentFields,
	type Event,
	events,
	type PageDriver,
	type RequestFailed,
} from "../portable/transport.ts"

/** What Chromium said of a command that failed. */
const messageOf = (error: RequestFailed) =>
	typeof error.cause === "string" ? error.cause : String(error.cause)

export const chromiumDevTools = (
	_id: number,
	ask: (fields: AgentFields) => Effect.Effect<unknown, RequestFailed>,
	/** Says, without waiting, that the agent let go of the page: its dialogs show again. */
	release: () => void,
): PageDriver => {
	const bus = events<DevToolsEvent>()
	let attached = false
	let closed = false

	const asked = (method: string, fields: AgentFields) =>
		Effect.suspend(() =>
			closed
				? Effect.fail(new DevToolsFailed({ method, message: "The page closed" }))
				: ask(fields).pipe(
						Effect.mapError((error) => new DevToolsFailed({ method, message: messageOf(error) })),
					),
		)

	const devTools: DevTools = {
		isAttached: () => attached,
		attach: asked("attach", { action: "watch", value: true }).pipe(
			Effect.tap(() =>
				Effect.sync(() => {
					attached = true
				}),
			),
			Effect.asVoid,
		),
		detach: () => {
			if (!attached) return
			attached = false
			release()
			bus.emit(DevToolsEvent.Detached())
		},
		send: (method, params, sessionId) =>
			asked(method, {
				action: "protocol",
				method,
				// As JSON: the parameters are the protocol's, which the line carries as they are.
				params: JSON.stringify(params),
				...(sessionId !== undefined && { session: sessionId }),
			}).pipe(
				Effect.flatMap((raw) =>
					decodeDevToolsAnswer(method, raw).pipe(
						Effect.mapError(
							() => new DevToolsFailed({ method, message: `Unexpected answer to ${method}` }),
						),
					),
				),
			),
		events: bus.stream,
	}

	return {
		devTools,
		receive: (event: Event) => {
			// What the page said before the agent attached, or after it let go, is nobody's.
			if (event._tag === "Protocol" && attached)
				bus.emit(
					DevToolsEvent.Message({
						method: event.method,
						params: event.params,
						sessionId: event.sessionId,
					}),
				)
		},
		close: () => {
			closed = true
			attached = false
			bus.end(DevToolsEvent.Detached())
		},
	}
}
