import { Effect } from "effect"
/** Frames no further apart than this are a window drawing smoothly, at any refresh rate from 60 Hz up. */
const STEADY_FRAME_MS = 25
/** On a slower screen, frames this many times its quickest apart are still that screen drawing smoothly. */
const STEADY_FRAME_SLACK = 1.5
/** How many of them in a row it takes to say so. */
const STEADY_FRAMES = 6
/** The cover holds as long as its rehearsal runs (`.intro-rehearsal` in `styles.css`) before it looks at its frames. */
const REHEARSAL = "450 millis"

export const steadyFrames = Effect.callback<void>((resume) => {
	let last: number | null = null
	let steady = 0
	let quickest = Number.POSITIVE_INFINITY
	const frame = (now: number) => {
		if (last !== null) {
			const gap = now - last
			quickest = Math.min(quickest, gap)
			steady = gap <= Math.max(STEADY_FRAME_MS, quickest * STEADY_FRAME_SLACK) ? steady + 1 : 0
		}
		last = now
		if (steady >= STEADY_FRAMES) resume(Effect.void)
		else handle = requestAnimationFrame(frame)
	}
	let handle = requestAnimationFrame(frame)
	return Effect.sync(() => cancelAnimationFrame(handle))
}).pipe(
	Effect.timeoutOption("4 seconds"),
	// Only once the rehearsal has run: the first frames are even before its drawing reaches the GPU.
	(steady) => Effect.andThen(Effect.sleep(REHEARSAL), steady),
)
