/**
 * What agent control makes of a portable host's pages beside tabs (`Engine.automation`): a page out of
 * sight at a device's size (`screenshot_devices`, styled shots), and the page an agent's script runs in
 * (`run_code`). Only on a host whose pages can be driven (`PageTransport.drive`).
 */
import { Effect, FiberSet, Schema } from "effect"
import { type Automation, type EngineSession, type Page, type View, ViewFailed } from "@bark/engine"
import type { AgentFields, Event, PageTransportDefinition, RequestFailed } from "./transport.ts"

/** A picture in what a script and Bark send each other, which JSON has no bytes for. */
const BYTES = "$bytes"

/** BOUNDARY: a script's payload, as JSON; its pictures arrive as `{ $bytes }`. */
const decodePayload = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
const isBytes = Schema.is(Schema.Struct({ [BYTES]: Schema.String }))
const revive = (value: unknown): unknown => {
	if (Array.isArray(value)) return value.map(revive)
	if (typeof value !== "object" || value === null) return value
	if (isBytes(value)) return new Uint8Array(Buffer.from(value[BYTES], "base64"))
	return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, revive(each)]))
}
/** BOUNDARY: what goes back to a script, with its pictures as `{ $bytes }`. */
const encodeAnswer = (value: unknown) =>
	JSON.stringify(value, (_key, each: unknown) =>
		each instanceof Uint8Array ? { [BYTES]: Buffer.from(each).toString("base64") } : each,
	)

/** The profile a script's page is in: its own, in memory, which nothing else uses. */
const SCRIPT_PROFILE = "bark-agent-script"

export const portableAutomation = (
	transport: PageTransportDefinition,
	/** A new page in the profile's session. */
	create: (profile: string) => View,
	/** A request of agent control's to the page (`Agent.swift`). */
	agent: (page: Page, fields: AgentFields) => Effect.Effect<unknown, RequestFailed>,
): Automation<Pick<EngineSession, "profile">> => {
	const opened = (profile: string) =>
		Effect.acquireRelease(
			Effect.sync(() => create(profile).page),
			(page) => Effect.sync(() => page.close()),
		)
	return {
		createOffscreenPage: (session, size) =>
			Effect.gen(function* () {
				const page = yield* opened(session.profile)
				// A page that is not drawn off screen pictures nothing: it is not handed back half made.
				yield* agent(page, { action: "offscreen", width: size.width, height: size.height }).pipe(
					Effect.mapError(({ cause }) => new ViewFailed({ cause })),
				)
				return page
			}),
		createScriptHost: (call, onConsole) =>
			Effect.gen(function* () {
				const page = yield* opened(SCRIPT_PROFILE)
				const runFork = yield* FiberSet.makeRuntime()
				const heard = (event: Event) => {
					if (event.id !== page.id) return
					if (event._tag === "Console") onConsole({ level: event.level, message: event.message })
					if (event._tag !== "Call") return
					const decoded = decodePayload(event.payload)
					const payload = decoded._tag === "Some" ? revive(decoded.value) : {}
					// The script waits on every call it makes: one that fails is answered with why, as a rejection.
					runFork(
						Effect.tryPromise(() => call(event.tag, payload)).pipe(
							Effect.match({
								onSuccess: (value) => ({ value: encodeAnswer(value) }),
								onFailure: ({ cause }) => ({
									error: cause instanceof Error ? cause.message : String(cause),
								}),
							}),
							Effect.flatMap((answer) =>
								agent(page, { action: "answer", call: event.serial, ...answer }),
							),
							Effect.catch((error) =>
								Effect.logWarning("A script's call went unanswered", error),
							),
						),
					)
				}
				yield* Effect.acquireRelease(
					Effect.sync(() => transport.listen(heard)),
					(stop) => Effect.sync(stop),
				)
				// A page without the script's bridge could never call: it is not handed back half made.
				yield* agent(page, { action: "scriptHost" }).pipe(
					Effect.mapError(({ cause }) => new ViewFailed({ cause })),
				)
				return { page }
			}),
	}
}
