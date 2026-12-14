/**
 * The system's light or dark appearance, as the native window reports it: one line as it attaches, then
 * one at each change (`Pages.publishAppearance` in `Window.swift`).
 *
 * The browser starts beside the native process, so it may read the appearance before the first report
 * and listen for changes only after it. Nothing is lost either way: a listener that starts after a
 * report hears of it at once, and reads again.
 */
import type { Scheme } from "@bark/protocol"
import { type Cause, Context, Deferred, Effect, Layer, Queue, Stream } from "effect"

export const systemAppearance = () => {
	const listeners = new Set<Queue.Queue<void, Cause.Done>>()
	let scheme: Scheme | undefined
	const reported = Deferred.makeUnsafe<void>()
	return {
		/** What the window last said, and Light until it has. */
		current: (): Scheme => scheme ?? "Light",
		/** Done at the first report: until then `current` is a guess. */
		known: Deferred.await(reported),
		/** Takes what the window reported (`appearance` in `Lines.ts`), which is then heard if it changed. */
		report: (next: Scheme) => {
			Deferred.doneUnsafe(reported, Effect.void)
			if (next === scheme) return
			scheme = next
			for (const queue of listeners) Queue.offerUnsafe(queue, undefined)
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

/** The system's appearance as one run's native window reports it (`systemAppearance`). */
export class SystemAppearance extends Context.Service<
	SystemAppearance,
	ReturnType<typeof systemAppearance>
>()("bark/rune/SystemAppearance") {
	/** A fresh one for each run: a new window reports again as it attaches. */
	static readonly layer = Layer.effect(SystemAppearance, Effect.sync(systemAppearance))
}
