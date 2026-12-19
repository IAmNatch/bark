import { Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { selectedTabDrawn } from "./Handoff.ts"

it("waits past Chromium's initial about:blank when restoring a web page", () =>
	Effect.runPromise(
		Effect.gen(function* () {
			let url = "about:blank"
			let loading = false
			const fiber = yield* Effect.forkChild(
				selectedTabDrawn(
					() => ({ url: () => url, isLoading: () => loading }),
					() => true,
				),
			)
			yield* TestClock.adjust("500 millis")
			expect(fiber.pollUnsafe()).toBeUndefined()

			url = "https://example.com/"
			loading = true
			yield* TestClock.adjust("200 millis")
			expect(fiber.pollUnsafe()).toBeUndefined()

			loading = false
			yield* TestClock.adjust("200 millis")
			yield* Fiber.join(fiber)
		}).pipe(Effect.provide(TestClock.layer())),
	))

it("reveals immediately on a genuinely blank tab", () =>
	Effect.runPromise(
		Effect.gen(function* () {
			const fiber = yield* Effect.forkChild(
				selectedTabDrawn(
					() => ({ url: () => "about:blank", isLoading: () => false }),
					() => false,
				),
			)
			yield* TestClock.adjust("150 millis")
			yield* Fiber.join(fiber)
		}).pipe(Effect.provide(TestClock.layer())),
	))
