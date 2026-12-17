import { describe, expect, it } from "vitest"
import { Effect, Fiber, Option, Stream } from "effect"
import { constVoid } from "effect/Function"
import { makePageMenus } from "./page-menu.ts"
import { withBrowser } from "./test-browser.ts"
import type { Command, Transport } from "./transport.ts"
import { makeView } from "./view.ts"

/** A host that keeps what it is told and answers each request with `answer`. */
const host = (answer: (request: Parameters<Transport["request"]>[0]) => string | null) => {
	const sent: Command[] = []
	const asked: Array<Parameters<Transport["request"]>[0]> = []
	const transport: Transport = {
		name: "Test",
		isolatedWorlds: true,
		send: (command) => void sent.push(command),
		request: (request) =>
			Effect.sync(() => {
				asked.push(request)
				return answer(request)
			}),
		listen: () => constVoid,
		quit: constVoid,
	}
	return { transport, sent, asked }
}

describe("A portable host's pages, as Electron's were", () => {
	it("say each renderer that went, and why, for the browser to count", () =>
		withBrowser((browser, memory, engine) =>
			Effect.gen(function* () {
				const gone = yield* Stream.runCollect(Stream.take(engine.processesGone, 2)).pipe(
					Effect.forkChild,
				)
				yield* Effect.yieldNow
				const page = browser.contentsOf(browser.openTab("https://crash.example/", true, "Today"))!
				const ui = memory.commands.find((cmd) => cmd.op === "createUi")!
				memory.emit({ _tag: "Crash", id: ui.id })
				memory.emit({ _tag: "Crash", id: 9999 })
				memory.emit({ _tag: "Crash", id: page.id, reason: "oom" })
				memory.emit({ _tag: "Crash", id: page.id })
				yield* Effect.yieldNow
				expect([...(yield* Fiber.join(gone))]).toEqual([
					{ process: "Renderer", reason: "oom" },
					{ process: "Renderer", reason: "crashed" },
				])
			}),
		))

	it("name the process a page draws in, until it goes", () =>
		withBrowser((browser, memory) =>
			Effect.sync(() => {
				const page = browser.contentsOf(browser.openTab("https://pid.example/", true, "Today"))!
				expect(page.processId?.()).toBeUndefined()
				memory.emit({ _tag: "Commit", id: page.id, url: "https://pid.example/", pid: 4242 })
				expect(page.processId?.()).toBe(4242)
				// A host that does not say keeps the last it said.
				memory.emit({ _tag: "Commit", id: page.id, url: "https://pid.example/next" })
				expect(page.processId?.()).toBe(4242)
				memory.emit({ _tag: "Crash", id: page.id })
				expect(page.processId?.()).toBeUndefined()
			}),
		))
})

describe("A portable view's top strip", () => {
	it("is the host's picture of it, and none for the browser's own UI", () =>
		Effect.gen(function* () {
			const strip = new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255])
			const { transport, asked } = host((request) =>
				request.op === "captureTop" ? Buffer.from(strip).toString("base64") : null,
			)
			const page = makeView(transport, 1, "default", constVoid, constVoid)
			page.receive({ _tag: "Ready", id: 1 })
			expect(Option.getOrThrow(yield* page.view.captureTop(12))).toEqual(strip)
			expect(asked).toEqual([{ op: "captureTop", id: 1, height: 12 }])

			const ui = makeView(transport, 2, null, constVoid, constVoid)
			ui.receive({ _tag: "Ready", id: 2 })
			expect(Option.isNone(yield* ui.view.captureTop(12))).toBe(true)
			expect(asked).toHaveLength(1)
		}).pipe(Effect.runPromise))

	it("is none when the page shows nothing", () =>
		Effect.gen(function* () {
			const { transport } = host(() => null)
			const page = makeView(transport, 1, "default", constVoid, constVoid)
			page.receive({ _tag: "Ready", id: 1 })
			expect(Option.isNone(yield* page.view.captureTop(12))).toBe(true)
		}).pipe(Effect.runPromise))
})

describe("A profile's items in its pages' own menus", () => {
	it("wait in the host, and run the one chosen while it is still the profile's", () => {
		const { transport, sent } = host(() => null)
		const menus = makePageMenus(transport)
		const ran: string[] = []
		menus.set("work", {
			label: "Bark mods",
			items: [
				{ label: "Notes · Save link", context: "link", run: () => void ran.push("link") },
				{ label: "Notes · Quote", context: "selection", run: () => void ran.push("quote") },
			],
		})
		expect(sent).toEqual([
			{
				op: "pageMenu",
				id: 0,
				profile: "work",
				label: "Bark mods",
				items: [
					{ key: 1, label: "Notes · Save link", context: "link" },
					{ key: 2, label: "Notes · Quote", context: "selection" },
				],
			},
		])
		menus.chosen({ key: 2 })
		expect(ran).toEqual(["quote"])
		// Replaced, the old items run nothing.
		menus.set("work", {
			label: "Bark mods",
			items: [{ label: "Notes · Page", context: "page", run: () => void ran.push("page") }],
		})
		menus.chosen({ key: 1 })
		menus.chosen({ key: 3 })
		expect(ran).toEqual(["quote", "page"])
		menus.forget("work")
		menus.chosen({ key: 3 })
		expect(ran).toEqual(["quote", "page"])
		expect(sent.at(-1)).toEqual({ op: "pageMenu", id: 0, profile: "work", label: "", items: [] })
	})

	it("are a session's, and chosen in a page they run", () =>
		withBrowser((browser, memory) =>
			Effect.sync(() => {
				const session = browser.session()
				let ran = 0
				Option.getOrThrow(session.setPageMenu)({
					label: "Bark mods",
					items: [{ label: "A · B", context: "page", run: () => void ran++ }],
				})
				const command = memory.commands.findLast((each) => each.op === "pageMenu")
				expect(command).toMatchObject({ profile: session.profile, items: [{ label: "A · B" }] })
				const key = command?.op === "pageMenu" ? command.items[0]?.key : undefined
				memory.emit({ _tag: "MenuItem", id: 1, key: key ?? -1 })
				expect(ran).toBe(1)
			}),
		))
})
