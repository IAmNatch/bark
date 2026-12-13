import { describe, expect, it } from "vitest"
import { Deferred, Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { constVoid } from "effect/Function"
import { makeView } from "../portable/view.ts"
import { webKitTransport } from "./bridge.ts"

const script = { op: "script", id: 1, code: "1" } as const
const result = (id: number, value: number) => JSON.stringify({ _tag: "Result", id, value })

describe("WebKit replies", () => {
	it("accepts a synchronous reply and propagates a failed write", async () => {
		const { transport, receive } = webKitTransport(() => receive(result(1, 42)), constVoid)
		expect(await Effect.runPromise(transport.request(script))).toBe(42)
		const error = new Error("Pipe closed")
		const broken = webKitTransport(() => {
			throw error
		}, constVoid)
		expect((await Effect.runPromise(Effect.flip(broken.transport.request(script)))).cause).toBe(error)
	})

	it("times out on the Effect clock and ignores a late reply on the next request", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const { transport, receive } = webKitTransport(constVoid, constVoid)
				const request = transport.request(script)
				const first = yield* Effect.forkChild(Effect.flip(request))
				yield* TestClock.adjust("15 seconds")
				expect((yield* Fiber.join(first)).cause).toMatchObject({
					_tag: "ProtocolError",
					message: "Request timed out",
				})
				const second = yield* Effect.forkChild(request)
				yield* TestClock.adjust(0)
				receive(result(1, 1))
				receive(result(2, 2))
				expect(yield* Fiber.join(second)).toBe(2)
			}).pipe(Effect.provide(TestClock.layer())),
		))

	it("ends pending scripts when the page closes and rejects further requests after shutdown", () =>
		Effect.runPromise(
			Effect.gen(function* () {
				const sent = yield* Deferred.make<void>()
				const { transport, receive } = webKitTransport(
					() => Deferred.doneUnsafe(sent, Effect.void),
					constVoid,
				)
				const { view, receive: pageEvent } = makeView(transport, 1, "test", constVoid, constVoid)
				pageEvent({ _tag: "Ready", id: 1 })
				const run = yield* Effect.forkChild(Effect.flip(view.page.run("1")))
				yield* Deferred.await(sent)
				view.page.close()
				expect(yield* Fiber.join(run)).toMatchObject({
					_tag: "ScriptFailed",
					cause: { _tag: "ViewFailed" },
				})
				receive(result(1, 42))
				transport.quit()
				expect((yield* Effect.flip(transport.request(script))).cause).toMatchObject({
					_tag: "HostExited",
				})
			}).pipe(Effect.timeout("2 seconds")),
		))
})
