import { Channel } from "@bark/protocol/channels"
import { Effect, Fiber } from "effect"
import { constVoid } from "effect/Function"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { nativeTransport, type NativeEngine } from "./native.ts"
import type { Event } from "./transport.ts"

const minimal: NativeEngine = { name: "Minimal", isolatedWorlds: false, features: ["ViewSource"] }

it("keeps a second engine's own capabilities and error codes", () => {
	const host = nativeTransport(minimal, constVoid, constVoid)
	const heard: Event[] = []
	host.transport.listen((event) => heard.push(event))
	expect(host.transport).toMatchObject(minimal)
	expect(host.transport.drive).toBeUndefined()
	expect(host.transport.keepsPages).toBeUndefined()
	const failure = { _tag: "Failed", id: 7, message: "Failed", domain: "NSURLErrorDomain", code: -1003 }
	host.receive(JSON.stringify(failure))
	expect(heard).toEqual([failure])
})

it("keeps privileged UI traffic off the native pipe, even for an existing UI id", () => {
	const lines: string[] = []
	const host = nativeTransport(minimal, (line) => lines.push(line), constVoid)
	const heard: Event[] = []
	host.transport.listen((event) => heard.push(event))
	const ui: Event[] = []
	host.chromeEvents.listen((event) => ui.push(event))
	const message = { channel: Channel.command, payload: "private", id: 7 }
	host.transport.send({ op: "createUi", role: "overlay", id: 7 })
	host.transport.send({ op: "ui", query: {}, id: 7 })
	host.transport.send({ op: "message", ...message })
	host.transport.send({ op: "resource", id: 7, mime: "image/png", data: "private" })
	expect(lines).toEqual([])
	const events = [
		{ _tag: "Message", ...message },
		{ _tag: "Resource", id: 7, url: "bark://profile" },
	] as const
	for (const event of events) host.receive(JSON.stringify(event))
	expect(heard).toEqual([])
	expect(ui).toEqual([])
	for (const event of events) host.chromeEvents.dispatch(event)
	expect(ui).toEqual(events)
	expect(heard).toEqual([])
	const shortcut = { _tag: "Shortcut", id: 2, key: "⌘S" }
	host.receive(JSON.stringify(shortcut))
	expect(ui.at(-1)).toEqual(shortcut)
	expect(heard).toEqual([])
	const media = { _tag: "Message", id: 8, channel: Channel.media, payload: { title: "Song" } }
	host.receive(JSON.stringify(media))
	expect(heard).toEqual([media])
	expect(ui).toEqual([...events, shortcut])
})

it("routes interleaved desktop and script replies without exposing them to the page adapter", () =>
	Effect.runPromise(
		Effect.gen(function* () {
			const seen: string[] = []
			const lines: string[] = []
			const host = nativeTransport(
				{
					...minimal,
					connect: () => ({
						translate(event) {
							seen.push(event._tag)
							return event
						},
					}),
				},
				(line) => lines.push(line),
				constVoid,
			)
			const desktop = yield* Effect.forkChild(host.ask({ op: "ask", id: 0 }))
			yield* TestClock.adjust(0)
			const page = yield* Effect.forkChild(host.transport.request({ op: "script", id: 1, code: "1" }))
			yield* TestClock.adjust(0)
			expect(lines.map((line) => JSON.parse(line))).toMatchObject([
				{ op: "ask", serial: 1 },
				{ op: "script", serial: 2 },
			])
			host.receive(JSON.stringify({ _tag: "Start", id: 1 }))
			host.receive(JSON.stringify({ _tag: "Result", id: 2, value: 1 }))
			host.receive(JSON.stringify({ _tag: "Result", id: 1, value: "private" }))
			expect(yield* Fiber.join(desktop)).toBe("private")
			expect(yield* Fiber.join(page)).toBe(1)
			expect(seen).toEqual(["Start"])
		}).pipe(Effect.provide(TestClock.layer())),
	))
