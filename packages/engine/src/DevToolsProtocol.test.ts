import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { decodeDevToolsAnswer, devToolsEvent } from "./DevToolsProtocol.ts"

describe("devToolsEvent", () => {
	it("decodes the event it names, and nothing else", () => {
		const opening = { method: "Page.javascriptDialogOpening", params: { type: "alert", message: "Hi" } }
		expect(devToolsEvent("Page.javascriptDialogOpening", opening)).toEqual(
			Option.some({ type: "alert", message: "Hi" }),
		)
		expect(devToolsEvent("Page.javascriptDialogClosed", opening)).toEqual(Option.none())
	})

	it("gives none for an event that is not what it says", () => {
		const broken = { method: "Target.detachedFromTarget", params: { sessionId: 7 } }
		expect(devToolsEvent("Target.detachedFromTarget", broken)).toEqual(Option.none())
	})
})

describe("decodeDevToolsAnswer", () => {
	it("decodes a command's answer with its schema, keeping only what it says", () => {
		const answer = { frameTree: { frame: { id: "F", url: "https://bark.dev" } } }
		expect(Effect.runSync(decodeDevToolsAnswer("Page.getFrameTree", answer))).toEqual({
			frameTree: { frame: { id: "F" } },
		})
		expect(Effect.runSync(Effect.exit(decodeDevToolsAnswer("Page.getFrameTree", {})))._tag).toBe(
			"Failure",
		)
	})

	it("reads nothing of the answer to a command that has none", () => {
		expect(Effect.runSync(decodeDevToolsAnswer("Input.insertText", { anything: true }))).toBeUndefined()
	})
})
