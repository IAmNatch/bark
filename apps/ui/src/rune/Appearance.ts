/**
 * The system's light or dark appearance, as the native window reports it: one line as it attaches, then
 * one at each change (`Pages.publishAppearance` in `Window.swift`).
 *
 * The browser starts beside the native process, so it may read the appearance before the first report
 * and listen for changes only after it. Nothing is lost either way: a listener that starts after a
 * report hears of it at once, and reads again.
 */
import type { Scheme } from "@bark/protocol"
import { type Cause, Effect, Queue, Stream } from "effect"

export const systemAppearance = () => {
	const listeners = new Set<Queue.Queue<void, Cause.Done>>()
	let scheme: Scheme | undefined
	let settle = () => {}
	const known = new Promise<void>((resolve) => {
		settle = resolve
	})
	return {
		/** What the window last said, and Light until it has. */
		current: (): Scheme => scheme ?? "Light",
		/** Settles at the first report: until then `current` is a guess. */
		known,
		/** Takes a line of the native process's. Whether it was a report, which is then heard. */
		report: (line: string) => {
			if (line !== "appearance Dark" && line !== "appearance Light") return false
			const next = line === "appearance Dark" ? "Dark" : "Light"
			if (next === scheme) return true
			scheme = next
			settle()
			for (const queue of listeners) Queue.offerUnsafe(queue, undefined)
			return true
		},
		/** Each change, after the report that already came, if one has. */
		changes: Stream.callback<void>((queue) =>
			Effect.acquireRelease(
				// In one step, so no report falls between the look and the listening.
				Effect.sync(() => {
					listeners.add(queue)
					if (scheme !== undefined) Queue.offerUnsafe(queue, undefined)
				}),
				() => Effect.sync(() => void listeners.delete(queue)),
			),
		),
	}
}
