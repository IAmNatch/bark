/**
 * Keeping Bark up when its native process (`bark-rune`) goes. That process draws the window and runs the
 * pages, so when it crashes the browser saves what it has, as for any quit, and starts again on a new one:
 * the window comes back with its tabs, which load again. A process that keeps crashing is let go, so
 * Bark quits with an error rather than flashing a window again and again.
 */
import { Clock, Effect } from "effect"
import type { ProcessExit } from "../../../shell/src/engine/process.ts"

/** How many crashes Bark starts again after within `RESTART_WINDOW_MS`; one more and it quits. */
export const RESTARTS = 3
export const RESTART_WINDOW_MS = 60_000

/**
 * Says yes to `limit` events in any `windowMs`, counting each one it says yes to, and no to one more
 * until the oldest of them is that long ago.
 */
export const budget = (limit: number, windowMs: number) => {
	const times: number[] = []
	return (now: number) => {
		while (times.length > 0 && now - (times[0] ?? now) >= windowMs) times.shift()
		if (times.length >= limit) return false
		times.push(now)
		return true
	}
}

/** How one run of the browser on a native process ended. */
export type Outcome = { readonly _tag: "Quit" } | { readonly _tag: "Crashed"; readonly exit: ProcessExit }

/** Whether the native process went without being asked to: a signal, or an exit code other than 0. */
export const crashed = ({ code, signal }: Pick<ProcessExit, "code" | "signal">) =>
	signal !== null || code !== 0

/** What a crash says: how the process went, and the last it said. */
export const describeExit = ({ code, signal, stderr }: ProcessExit) =>
	[
		`Bark's native process (bark-rune) exited ${signal === null ? `with code ${code}` : `on ${signal}`}`,
		...(stderr.length === 0 ? [] : ["Its last lines:", ...stderr.map((line) => "  " + line)]),
	].join("\n")

/**
 * Runs `launch` until a run ends in a quit. After a crash, `report` hears of it and, while `allowed` says
 * so at the time on the `Clock`, the browser is launched again (`launch(true)`). Ends with the crash it
 * gave up on, if it did.
 */
export const supervise = <E, R>(
	launch: (restarted: boolean) => Effect.Effect<Outcome, E, R>,
	report: (exit: ProcessExit, restarting: boolean) => Effect.Effect<void>,
	allowed: (now: number) => boolean = budget(RESTARTS, RESTART_WINDOW_MS),
): Effect.Effect<ProcessExit | undefined, E, R> =>
	Effect.gen(function* () {
		let restarted = false
		for (;;) {
			const outcome = yield* launch(restarted)
			if (outcome._tag === "Quit") return undefined
			const again = allowed(yield* Clock.currentTimeMillis)
			yield* report(outcome.exit, again)
			if (!again) return outcome.exit
			restarted = true
		}
	})
