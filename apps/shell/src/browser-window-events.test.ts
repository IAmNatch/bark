/**
 * The window's events as the browser starts: the host may say the window lost the key, or that ⌃ was let
 * go, before `Browser.make` is through. Every binding the handler reaches must already be there, or the
 * event throws (a TDZ `ReferenceError`, logged as "The window's event failed") and the UI keeps the window
 * key.
 */
import { applyBrowserUpdate, BrowserUpdate, type BrowserSnapshot } from "@bark/protocol"
import { Channel } from "@bark/protocol/channels"
import { Cause, Effect, Layer, Logger, Schema } from "effect"
import { expect, it } from "vitest"
import { memoryBrowser, withBrowser } from "./engine/portable/test-browser.ts"

const decode = Schema.decodeUnknownSync(BrowserUpdate)

it("lets the window go from key when it is blurred and ⌃ is let go as the browser starts", () => {
	const errors: Array<string> = []
	const logger = Logger.make(({ logLevel, message, cause }) => {
		if (logLevel === "Error" || logLevel === "Fatal")
			errors.push(`${String(message)} ${Cause.pretty(cause)}`)
	})
	let started = false
	let said = 0
	return withBrowser(
		(_browser, memory) =>
			Effect.gen(function* () {
				started = true
				expect(said).toBeGreaterThan(0)
				/** The last state each view was sent, from the updates sent to it. */
				const published = () => {
					const latest = new Map<number, BrowserSnapshot | undefined>()
					for (const command of memory.commands)
						if (command.op === "message" && command.channel === Channel.state)
							latest.set(
								command.id,
								applyBrowserUpdate(latest.get(command.id), decode(command.payload)),
							)
					return [...latest.values()]
				}
				while (
					published().length === 0 ||
					published().some((each) => each?.state.windowKey !== false)
				)
					yield* Effect.sleep(5)
				expect(errors.filter((each) => each.includes("The window's event failed"))).toEqual([])
			}),
		{
			runtime: memoryBrowser().pipe(Layer.provideMerge(Logger.layer([logger]))),
			timeout: "20 seconds",
			// From the main window's making until the browser is up, the host keeps saying the window lost the key
			// and ⌃ was let go: after each command the shell sends, as a host answers, and every millisecond
			// between, so some land while `Browser.make` runs on past its subscription.
			beforeStart: (memory) => {
				let window: number | undefined
				let ticking: ReturnType<typeof setInterval> | undefined
				const say = () => {
					if (window === undefined) return
					if (started) return clearInterval(ticking)
					said += 1
					memory.emit({ _tag: "Key", id: window, active: false })
					memory.emit({ _tag: "ControlReleased", id: window })
				}
				const stop = memory.onCommand((command) => {
					if (started) return stop()
					if (command.op === "window" && command.role === "main" && window === undefined) {
						window = command.id
						ticking = setInterval(say, 1)
					}
					queueMicrotask(say)
				})
			},
		},
	)
})
