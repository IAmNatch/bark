import { ShellCommand } from "@bark/protocol"
import { Deferred, Effect, Fiber, Layer } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { expect, it } from "vitest"
import { Feedback } from "../../feedback.ts"
import { memoryBrowser, withBrowser } from "./test-browser.ts"

const submit = ShellCommand.cases.SubmitFeedback.make({
	kind: "Idea",
	title: "Test",
	details: "",
	screenshot: false,
	diagnostics: false,
})

/** Hold the response until the test has changed sheets. Join the submission before observing its effects. */
const controlledFeedback = () => {
	const started = Deferred.makeUnsafe<Fiber.Fiber<unknown, unknown>>()
	const reply = Deferred.makeUnsafe<Response>()
	const requests: string[] = []
	const client = HttpClient.make((request) =>
		Effect.gen(function* () {
			requests.push(request.method)
			return HttpClientResponse.fromWeb(request, yield* Deferred.await(reply))
		}),
	)
	const feedback = Layer.effect(
		Feedback,
		Effect.gen(function* () {
			const real = yield* Feedback.make
			return Feedback.of({
				send: (report) =>
					Effect.gen(function* () {
						yield* Deferred.succeed(started, yield* Effect.fiber)
						return yield* real.send(report)
					}),
			})
		}),
	).pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, client)))
	return {
		runtime: memoryBrowser({ feedback }),
		requests,
		started: Deferred.await(started),
		complete: (response: Response) => Deferred.succeed(reply, response),
	}
}

it("does not replay a failed feedback POST, even on a transient proxy error", () => {
	const control = controlledFeedback()
	return withBrowser(
		(browser) =>
			Effect.gen(function* () {
				browser.runUserAction("SendFeedback", "Ui")
				browser.run(submit)
				const pending = yield* control.started
				browser.run(submit)
				yield* control.complete(new Response(null, { status: 502 }))
				yield* Fiber.join(pending)
				expect(control.requests).toEqual(["POST"])
				expect(browser.state().overlay).toEqual({ _tag: "Feedback", sending: false, failed: true })
			}),
		control,
	)
})

it.each([201, 502])("keeps a reopened feedback sheet intact when the old request returns %i", (status) => {
	const control = controlledFeedback()
	return withBrowser(
		(browser) =>
			Effect.gen(function* () {
				browser.runUserAction("SendFeedback", "Ui")
				browser.run(submit)
				const pending = yield* control.started
				browser.run(ShellCommand.cases.CloseOverlay.make({}))
				browser.runUserAction("SendFeedback", "Ui")
				yield* control.complete(Response.json({ url: "https://example.org/1" }, { status }))
				yield* Fiber.join(pending)
				expect(browser.state().overlay).toEqual({ _tag: "Feedback", sending: false, failed: false })
			}),
		control,
	)
})

it("closes the submitting sheet after a successful response", () => {
	const control = controlledFeedback()
	return withBrowser(
		(browser) =>
			Effect.gen(function* () {
				browser.runUserAction("SendFeedback", "Ui")
				browser.run(submit)
				const pending = yield* control.started
				yield* control.complete(Response.json({ url: "https://example.org/1" }, { status: 201 }))
				yield* Fiber.join(pending)
				expect(browser.state().overlay).toBeNull()
				expect(control.requests).toEqual(["POST"])
			}),
		control,
	)
})
