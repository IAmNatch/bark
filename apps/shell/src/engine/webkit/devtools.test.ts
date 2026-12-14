import { describe, expect, it } from "vitest"
import { Effect, Stream } from "effect"
import type { DevToolsEvent } from "@bark/engine"
import { type AgentFields, type AgentValue, RequestFailed } from "../portable/transport.ts"
import { webKitDevTools } from "./devtools.ts"

/**
 * A page's host as `Agent.swift` answers agent requests: `answer` gives each request's reply, or a
 * failure as the host words it. Every request is kept, in order.
 */
const host = (answer: (fields: AgentFields) => AgentValue | RequestFailed = () => null) => {
	const asked: Array<AgentFields> = []
	let released = 0
	const driver = webKitDevTools(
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
const send = (
	driver: ReturnType<typeof host>["driver"],
	method: string,
	params: Record<string, unknown> = {},
) => Effect.runPromise(driver.devTools.send(method, params))
const failure = (
	driver: ReturnType<typeof host>["driver"],
	method: string,
	params: Record<string, unknown> = {},
) => Effect.runPromise(Effect.flip(driver.devTools.send(method, params)))

describe("WebKit's DevTools", () => {
	it("fails a command WebKit has no equivalent for, naming it, without asking the host", async () => {
		const { driver, asked } = host()
		const error = await failure(driver, "Network.enable")
		expect(error).toMatchObject({
			method: "Network.enable",
			message: "WebKit has no equivalent of Network.enable",
		})
		expect(asked).toEqual([])
	})

	it("answers what Chromium needs turned on at once", async () => {
		const { driver, asked } = host()
		expect(await send(driver, "Page.enable")).toEqual({})
		expect(await send(driver, "Target.setAutoAttach", { autoAttach: true })).toEqual({})
		expect(await send(driver, "Page.getFrameTree")).toEqual({ frameTree: { frame: { id: "0" } } })
		expect(asked).toEqual([])
	})

	it("runs in a frame's isolated world, the frame's for its context", async () => {
		const { driver, asked } = host((fields) => (fields.code === "return true" ? true : { title: "Bark" }))
		const world = await send(driver, "Page.createIsolatedWorld", { frameId: "0/1", worldName: "bark" })
		expect(world).toEqual({ executionContextId: 1 })
		// The same frame's world again is the same context.
		expect(await send(driver, "Page.createIsolatedWorld", { frameId: "0/1" })).toEqual(world)
		const evaluated = await send(driver, "Runtime.evaluate", {
			expression: "page.read();",
			contextId: 1,
			returnByValue: true,
		})
		expect(evaluated).toEqual({ result: { value: { title: "Bark" } } })
		expect(asked.at(-1)).toMatchObject({
			action: "run",
			frame: "0/1",
			world: "agent",
			mode: "call",
			code: "return (\npage.read()\n)",
		})
	})

	it("runs without a context in the main frame's page world", async () => {
		const { driver, asked } = host(() => 2)
		expect(await send(driver, "Runtime.evaluate", { expression: "1 + 1", returnByValue: true })).toEqual({
			result: { value: 2 },
		})
		expect(asked[0]).toMatchObject({ frame: "0", world: "page" })
		const error = await failure(driver, "Runtime.evaluate", { expression: "1", contextId: 9 })
		expect(error.message).toBe("Cannot find context with specified id")
	})

	it("gives what a script threw as exceptionDetails, and runs statements as a script", async () => {
		const { driver, asked } = host((fields) =>
			fields.mode === "evaluate"
				? true
				: new RequestFailed({
						cause: String(fields.code).includes("throw")
							? "exception: Error: no"
							: "exception: SyntaxError: Unexpected token ';'",
					}),
		)
		expect(
			await send(driver, "Runtime.evaluate", { expression: "throw 1", returnByValue: true }),
		).toEqual({
			result: {},
			exceptionDetails: { text: "Error: no", exception: { description: "Error: no" } },
		})
		expect(
			await send(driver, "Runtime.evaluate", { expression: "const a = 1; a;", returnByValue: true }),
		).toEqual({ result: { value: true } })
		expect(asked.at(-1)).toMatchObject({ mode: "evaluate", code: "const a = 1; a;" })
	})

	it("fails as the host does when the frame is gone", async () => {
		const { driver } = host(() => new RequestFailed({ cause: "Cannot find context: the frame has gone" }))
		const error = await failure(driver, "Page.createIsolatedWorld", { frameId: "0/3" })
		expect(error).toMatchObject({
			method: "Page.createIsolatedWorld",
			message: "Cannot find context: the frame has gone",
		})
	})

	it("keeps an object in its frame's world and finds the frame an iframe shows", async () => {
		const { driver, asked } = host((fields) =>
			fields.code === "return true" ? true : String(fields.code).includes("window.length") ? 2 : "7",
		)
		await send(driver, "Page.createIsolatedWorld", { frameId: "0/1" })
		const kept = await send(driver, "Runtime.evaluate", { expression: "lookup()", contextId: 1 })
		expect(kept).toEqual({ result: { objectId: "0/1|7" } })
		expect(await send(driver, "DOM.describeNode", { objectId: "0/1|7" })).toEqual({
			node: { frameId: "0/1/2" },
		})
		expect(asked.at(-1)).toMatchObject({ frame: "0/1", arguments: { key: "7" } })
		await send(driver, "Runtime.releaseObject", { objectId: "0/1|7" })
		expect(asked.at(-1)).toMatchObject({ frame: "0/1", code: "globalThis.__barkObjects?.delete(key)" })
	})

	it("stages files and clicks the input, failing when the page takes none", async () => {
		const taken = host((fields) =>
			fields.action === "files" ? null : fields.action === "run" ? null : undefined,
		)
		await send(taken.driver, "DOM.setFileInputFiles", { objectId: "0|3", files: ["/tmp/a.txt"] })
		expect(taken.asked.map((fields) => fields.action)).toEqual(["files", "run"])
		expect(taken.asked[0]).toMatchObject({ files: ["/tmp/a.txt"] })
		const ignored = host((fields) =>
			fields.action === "files" ? new RequestFailed({ cause: "The page did not ask for files" }) : null,
		)
		const error = await failure(ignored.driver, "DOM.setFileInputFiles", { objectId: "0|3", files: [] })
		expect(error.message).toBe("The page did not ask for files")
	})

	it("pictures a clip on the page at its scale, and the viewport without one", async () => {
		const { driver, asked } = host(() => "iVBORw0K")
		expect(
			await send(driver, "Page.captureScreenshot", {
				format: "jpeg",
				quality: 70,
				clip: { x: 0, y: 900, width: 400, height: 300, scale: 0.5 },
				captureBeyondViewport: true,
			}),
		).toEqual({ data: "iVBORw0K" })
		expect(asked[0]).toEqual({
			action: "shot",
			clip: { x: 0, y: 900, width: 400, height: 300 },
			scale: 0.5,
			format: "jpeg",
			quality: 70,
		})
		await send(driver, "Page.captureScreenshot", { format: "png" })
		expect(asked[1]).toMatchObject({ clip: null, scale: 1 })
	})

	it("sends input as the host's events and text", async () => {
		const { driver, asked } = host()
		await send(driver, "Input.dispatchMouseEvent", {
			type: "mousePressed",
			x: 10,
			y: 20,
			button: "left",
			clickCount: 1,
		})
		await send(driver, "Input.dispatchKeyEvent", {
			type: "keyDown",
			key: "a",
			code: "KeyA",
			text: "a",
			commands: [],
		})
		await send(driver, "Input.insertText", { text: "Ada" })
		expect(asked).toEqual([
			{ action: "mouse", type: "mousePressed", x: 10, y: 20, button: "left", clickCount: 1 },
			{ action: "key", type: "keyDown", key: "a", code: "KeyA", text: "a", commands: [] },
			{ action: "text", text: "Ada" },
		])
	})

	it("emulates a device on the host's offscreen page", async () => {
		const { driver, asked } = host()
		await send(driver, "Emulation.setDeviceMetricsOverride", {
			width: 393,
			height: 852,
			deviceScaleFactor: 3,
			mobile: true,
		})
		await send(driver, "Emulation.setUserAgentOverride", { userAgent: "Phone" })
		await send(driver, "Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 })
		await send(driver, "Emulation.setScrollbarsHidden", { hidden: true })
		await send(driver, "Emulation.setDefaultBackgroundColorOverride", {
			color: { r: 0, g: 0, b: 0, a: 0 },
		})
		expect(asked).toEqual([
			{ action: "emulate", width: 393, height: 852, scale: 3 },
			{ action: "emulate", userAgent: "Phone" },
			{ action: "emulate", touch: true },
			{ action: "emulate", scrollbars: false },
			{ action: "emulate", transparent: true },
		])
	})

	it("tells of the page's dialogs while attached, answers them, and lets go", async () => {
		const { driver, asked, released } = host()
		await Effect.runPromise(driver.devTools.attach)
		expect(driver.devTools.isAttached()).toBe(true)
		expect(asked[0]).toEqual({ action: "watch", value: true })
		const heard = Effect.runPromise(Stream.runCollect(Stream.take(driver.devTools.events, 3)))
		await Promise.resolve()
		driver.receive({ _tag: "Dialog", id: 1, kind: "prompt", message: "Name?", prompt: "Ada" })
		await send(driver, "Page.handleJavaScriptDialog", { accept: true, promptText: "Grace" })
		expect(asked.at(-1)).toEqual({ action: "dialog", accept: true, text: "Grace" })
		driver.receive({ _tag: "DialogClosed", id: 1 })
		driver.devTools.detach()
		const events: ReadonlyArray<DevToolsEvent> = await heard
		expect(events.map((event) => (event._tag === "Message" ? event.method : event._tag))).toEqual([
			"Page.javascriptDialogOpening",
			"Page.javascriptDialogClosed",
			"Detached",
		])
		expect(events[0]).toMatchObject({
			params: { type: "prompt", message: "Name?", defaultPrompt: "Ada" },
		})
		expect(released()).toBe(1)
		expect(driver.devTools.isAttached()).toBe(false)
	})

	it("fails every command once the page has closed, and ends its events", async () => {
		const { driver } = host()
		driver.close()
		expect((await failure(driver, "Input.insertText", { text: "a" })).message).toBe("The page closed")
		expect((await Effect.runPromise(Effect.flip(driver.devTools.attach))).message).toBe("The page closed")
		const events = await Effect.runPromise(Stream.runCollect(driver.devTools.events))
		expect(events.map((event) => event._tag)).toEqual(["Detached"])
	})
})
