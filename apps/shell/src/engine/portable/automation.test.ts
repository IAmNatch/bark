import { describe, expect, it } from "vitest"
import { Effect } from "effect"
import type { Page, Session, View } from "@bark/engine"
import { portableAutomation } from "./automation.ts"
import { RequestFailed, type AgentFields, type Event, type Transport } from "./transport.ts"

/** A host whose pages answer agent requests with `answer`, and whose events `emit` sends. */
const host = (answer: (fields: AgentFields) => Effect.Effect<unknown, RequestFailed>) => {
	const listeners = new Set<(event: Event) => void>()
	const asked: Array<AgentFields> = []
	const closed: Array<number> = []
	// SAFETY: automation reads nothing of the transport but `listen`.
	const transport = {
		listen: (listener: (event: Event) => void) => {
			listeners.add(listener)
			return () => void listeners.delete(listener)
		},
	} as unknown as Transport
	let next = 0
	const automation = portableAutomation(
		transport,
		() => {
			const id = ++next
			// SAFETY: automation reads a page's id and closes it, and nothing else.
			return { page: { id, close: () => void closed.push(id) } as unknown as Page } as View
		},
		(_page, fields) => {
			asked.push(fields)
			return answer(fields)
		},
	)
	const emit = (event: Event) => listeners.forEach((listener) => listener(event))
	return { automation, asked, closed, emit }
}

// SAFETY: automation reads only the session's profile.
const session = { profile: "work" } as Session

describe("portable automation", () => {
	it("hands back no offscreen page it could not set up, and closes it", async () => {
		const { automation, closed } = host(() => Effect.fail(new RequestFailed({ cause: "No window" })))
		const exit = await Effect.runPromiseExit(
			Effect.scoped(automation.createOffscreenPage(session, { width: 390, height: 844 })),
		)
		expect(exit._tag).toBe("Failure")
		expect(closed).toEqual([1])
	})

	it("answers a script's call that failed with why, so the script is not left waiting", async () => {
		const { automation, asked, emit } = host(() => Effect.succeed(null))
		await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					const { page } = yield* automation.createScriptHost(
						(tag) =>
							tag === "ok"
								? Promise.resolve({ fine: true })
								: Promise.reject(new Error("No tab")),
						() => {},
					)
					emit({ _tag: "Call", id: page.id, serial: 1, tag: "ok", payload: "{}" })
					emit({ _tag: "Call", id: page.id, serial: 2, tag: "broken", payload: "{}" })
					while (asked.filter((fields) => fields.action === "answer").length < 2)
						yield* Effect.sleep(1)
				}),
			),
		)
		expect(asked.filter((fields) => fields.action === "answer")).toEqual([
			{ action: "answer", call: 1, value: '{"fine":true}' },
			{ action: "answer", call: 2, error: "No tab" },
		])
	})
})
