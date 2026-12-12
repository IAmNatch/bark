import { Effect } from "effect"
import { makeTimer } from "./timers.ts"
import type { Storage } from "./storage.ts"

/** One document per profile. Only a successful commit advances the durable copy. */
export const makeSessionWriter = Effect.fnUntraced(function* (
	storage: Pick<Storage["Service"], "save" | "saveNow">,
	file: string,
	read: () => string,
	enabled: () => boolean,
	delayMs = 1000,
) {
	const timer = yield* makeTimer
	const cosmetic = yield* makeTimer
	let revision = 0
	let durable = 0
	let committed: string | undefined
	let inFlight = false
	let failures = 0
	const cancel = () => {
		timer.cancel()
		cosmetic.cancel()
	}
	const save: Effect.Effect<void> = Effect.suspend(() => {
		if (!enabled() || inFlight || revision === durable) return Effect.void
		cancel()
		const text = read()
		const turn = revision
		if (text === committed) {
			durable = turn
			return Effect.void
		}
		inFlight = true
		return storage.save(file, text).pipe(
			Effect.map((ok) => {
				inFlight = false
				// A synchronous flush can overtake this write during shutdown.
				if (turn <= durable) return
				if (ok) {
					committed = text
					durable = turn
					failures = 0
				} else failures++
				if (revision !== durable && enabled()) {
					const delay = ok ? delayMs : Math.min(30000, 1000 * 2 ** Math.min(failures, 5))
					timer.startIfIdle(delay, save)
				}
			}),
		)
	})
	return {
		pending: () => revision !== durable,
		restored: (text: string) => {
			committed = text
		},
		changed: (cosmeticOnly = false) => {
			revision++
			if (cosmeticOnly) cosmetic.startIfIdle(10000, save)
			else timer.startIfIdle(delayMs, save)
		},
		save,
		flush: () => {
			cancel()
			if (!enabled()) return
			const text = read()
			// An in-flight write could still replace a change that was just undone.
			if (!inFlight && text === committed) {
				durable = revision
				return
			}
			if (storage.saveNow(file, text)) {
				committed = text
				durable = ++revision
			}
		},
	}
})
