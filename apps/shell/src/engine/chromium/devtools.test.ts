import { describe, expect, it } from "vitest"
import { Effect, Fiber, Stream } from "effect"
import { DevToolsEvent } from "@bark/engine"
import { type AgentFields, type AgentValue, RequestFailed } from "../portable/transport.ts"
import { chromiumDevTools } from "./devtools.ts"

/**
 * A Chromium page's host as `bark-chromium` answers agent requests: `answer` gives each request's reply,
 * or a failure as Chromium words it. Every request is kept, in order.
 */
const host = (answer: (fields: AgentFields) => AgentValue | RequestFailed = () => ({})) => {
	const asked: Array<AgentFields> = []
	let released = 0
	const driver = chromiumDevTools(
		1,
		(fields) =>
			Effect.suspend(() => {
				asked.push(fields)
				const reply = answer(fields)
				return reply instanceof RequestFailed ? Effect.fail(reply) : Effect.succeed(reply)
			}),
		() => {
			released++
		},
	)
	return { driver, asked, released: () => released }
}

const protocol = (method: string, params: unknown, sessionId?: string) =>
	({ _tag: "Protocol", id: 1, method, params, ...(sessionId !== undefined && { sessionId }) }) as const

describe("Chromium's DevTools", () => {
	it("sends every command as it is, in the session it is for, and gives Chromium's answer", async () => {
		const { driver, asked } = host(() => ({ executionContextId: 7 }))
		const params = { frameId: "F", worldName: "bark" }
		expect(await Effect.runPromise(driver.devTools.send("Page.createIsolatedWorld", params))).toEqual({
			executionContextId: 7,
		})
		await Effect.runPromise(driver.devTools.send("Input.insertText", { text: "hi" }, "S"))
		expect(asked).toEqual([
			{ action: "protocol", method: "Page.createIsolatedWorld", params: JSON.stringify(params) },
			{ action: "protocol", method: "Input.insertText", params: '{"text":"hi"}', session: "S" },
		])
	})

	it("decodes Chromium's answer as the method's, and reads none for a command that has none", async () => {
		const wrong = host(() => ({ executionContextId: "seven" }))
		const error = await Effect.runPromise(
			Effect.flip(wrong.driver.devTools.send("Page.createIsolatedWorld", { frameId: "F" })),
		)
		expect(error).toMatchObject({
			method: "Page.createIsolatedWorld",
			message: "Unexpected answer to Page.createIsolatedWorld",
		})
		const anything = host(() => "whatever Chromium says")
		expect(await Effect.runPromise(anything.driver.devTools.send("Page.enable", {}))).toBeUndefined()
	})

	it("fails a command as Chromium words its failure, naming the method", async () => {
		const { driver } = host(() => new RequestFailed({ cause: "No dialog is showing" }))
		const error = await Effect.runPromise(
			Effect.flip(driver.devTools.send("Page.handleJavaScriptDialog", { accept: true })),
		)
		expect(error).toMatchObject({
			method: "Page.handleJavaScriptDialog",
			message: "No dialog is showing",
		})
	})

	it("hears the page's events, with their sessions, only while attached", async () => {
		const { driver, asked, released } = host()
		const heard = await Effect.runPromise(
			Effect.gen(function* () {
				const reading = yield* Stream.runCollect(driver.devTools.events).pipe(Effect.forkChild)
				yield* Effect.yieldNow
				driver.receive(protocol("Page.javascriptDialogOpening", { type: "alert" }))
				yield* driver.devTools.attach
				expect(driver.devTools.isAttached()).toBe(true)
				driver.receive(protocol("Target.attachedToTarget", { sessionId: "S" }))
				driver.receive(protocol("Page.javascriptDialogOpening", { type: "confirm" }, "S"))
				// What drives a dialog is not WebKit's: Chromium says it itself.
				driver.receive({ _tag: "Dialog", id: 1, kind: "alert", message: "WebKit's" })
				driver.devTools.detach()
				driver.receive(protocol("Page.javascriptDialogClosed", {}))
				driver.close()
				return yield* Fiber.join(reading)
			}),
		)
		expect(asked).toEqual([{ action: "watch", value: true }])
		expect(released()).toBe(1)
		expect(heard).toEqual([
			DevToolsEvent.Message({
				method: "Target.attachedToTarget",
				params: { sessionId: "S" },
				sessionId: undefined,
			}),
			DevToolsEvent.Message({
				method: "Page.javascriptDialogOpening",
				params: { type: "confirm" },
				sessionId: "S",
			}),
			DevToolsEvent.Detached(),
			DevToolsEvent.Detached(),
		])
	})

	it("lets go once, and asks nothing of a page that closed", async () => {
		const { driver, asked, released } = host()
		driver.devTools.detach()
		expect(released()).toBe(0)
		await Effect.runPromise(driver.devTools.attach)
		driver.devTools.detach()
		driver.devTools.detach()
		expect(released()).toBe(1)
		driver.close()
		const error = await Effect.runPromise(Effect.flip(driver.devTools.send("Page.enable", {})))
		expect(error).toMatchObject({ method: "Page.enable", message: "The page closed" })
		const attaching = await Effect.runPromise(Effect.flip(driver.devTools.attach))
		expect(attaching).toMatchObject({ method: "attach", message: "The page closed" })
		expect(asked).toEqual([{ action: "watch", value: true }])
	})
})
