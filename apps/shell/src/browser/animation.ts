/**
 * The browser's own animations (the sidebar sliding, a Little Arc growing into the window) as Effects: each
 * runs in a fiber its owner keeps, and interrupting the fiber stops it, wherever it is.
 *
 * They run on the display's time (`performance.now()` and the system's timer), not on Effect's `Clock`: what
 * they move is on screen, and must keep pace with the host's own animations (`Desktop.animateSidebar`) and
 * the window server, which a test's clock does not move.
 */
import { Effect } from "effect"

/** How often a frame is drawn: as often as a ProMotion display draws. */
const FRAME_MS = 1000 / 120

/**
 * Calls `move` with the progress from 0 to 1 over `durationMs`, a frame at a time, ending once it has been
 * called with 1.
 */
export const frames = (durationMs: number, move: (progress: number) => void): Effect.Effect<void> =>
	Effect.callback<void>((resume) => {
		const start = performance.now()
		const timer = setInterval(() => {
			const progress = Math.min(1, (performance.now() - start) / durationMs)
			move(progress)
			if (progress < 1) return
			clearInterval(timer)
			resume(Effect.void)
		}, FRAME_MS)
		return Effect.sync(() => clearInterval(timer))
	})

/**
 * `frames` on the host's own clock, where it drives an animation itself (`Desktop.animateSidebar`): `animate`
 * gives back how to cancel it, which interrupting does.
 */
export const hostFrames = (
	animate: (durationMs: number, move: (progress: number) => number) => () => void,
	durationMs: number,
	move: (progress: number) => number,
): Effect.Effect<void> =>
	Effect.callback<void>((resume) => {
		const cancel = animate(durationMs, (progress) => {
			const at = move(progress)
			if (progress >= 1) resume(Effect.void)
			return at
		})
		return Effect.sync(cancel)
	})
