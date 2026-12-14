/**
 * Keeping Bark up when its native process (`bark-rune`) goes. That process draws the window and runs the
 * pages, so when it crashes the browser saves what it has, as for any quit, and starts again on a new one:
 * the window comes back with its tabs, which load again. A process that keeps crashing is let go, so
 * Bark quits with an error rather than flashing a window again and again.
 */
import { Cause, Clock, Context, Effect, Layer, type Scope } from "effect"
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

/** How many failures nothing else caught are logged; past it they are let go, so one that repeats does not flood. */
const MAX_STRAYS = 20

const logToConsole = (what: string, cause: Cause.Cause<unknown>) =>
	Effect.runSync(Effect.logError(what, cause))
const exitToConsole = (exit: ProcessExit) => console.error(describeExit(exit))

export interface CrashReportsDefinition {
	/** BOUNDARY: whatever was thrown or rejected with, which nothing else caught. */
	readonly stray: (what: string, error: unknown) => void
	/** Logs a failure, within the budget of strays. */
	readonly log: (what: string, cause: Cause.Cause<unknown>) => void
	/** Logs how the native process went. */
	readonly exit: (exit: ProcessExit) => void
	/**
	 * From now until the scope closes, what is logged goes through the logger of the browser this runs in,
	 * which reports it as it does its own errors when the user shares usage (`telemetry.ts`). Before and
	 * after, it goes to the console.
	 */
	readonly throughBrowser: Effect.Effect<void, never, Scope.Scope>
}

/**
 * What escapes everything else, and how the native process went: logged, and for a smoke run fatal, as
 * it always has been. It hears the process's uncaught exceptions and unhandled rejections while it is up.
 */
export class CrashReports extends Context.Service<CrashReports, CrashReportsDefinition>()(
	"bark/rune/CrashReports",
) {
	static readonly layer = (smoke: boolean) =>
		Layer.effect(
			CrashReports,
			Effect.gen(function* () {
				let logStray = logToConsole
				let logExit = exitToConsole
				const strays = budget(MAX_STRAYS, Number.POSITIVE_INFINITY)
				const log = (what: string, cause: Cause.Cause<unknown>) => {
					if (!strays(Date.now())) return
					try {
						logStray(what, cause)
					} catch {
						// Logging it failed too: there is nothing left to tell, and throwing here would end the process.
					}
				}
				const stray = (what: string, error: unknown) => {
					// A smoke run fails on one, as it always has.
					if (smoke) {
						console.error(what, error)
						process.exit(1)
					}
					log(what, Cause.die(error))
				}
				const uncaught = (error: unknown) => stray("Uncaught exception", error)
				const unhandled = (reason: unknown) => stray("Unhandled rejection", reason)
				yield* Effect.acquireRelease(
					Effect.sync(() => {
						process.on("uncaughtException", uncaught)
						process.on("unhandledRejection", unhandled)
					}),
					() =>
						Effect.sync(() => {
							process.off("uncaughtException", uncaught)
							process.off("unhandledRejection", unhandled)
						}),
				)
				return CrashReports.of({
					stray,
					log,
					exit: (exit) => logExit(exit),
					throughBrowser: Effect.gen(function* () {
						const runFork = Effect.runForkWith(yield* Effect.context<never>())
						yield* Effect.acquireRelease(
							Effect.sync(() => {
								logStray = (what, cause) => void runFork(Effect.logError(what, cause))
								logExit = (exit) =>
									void runFork(
										Effect.logError(describeExit(exit)).pipe(
											Effect.annotateLogs({
												code: exit.code ?? "none",
												signal: exit.signal ?? "none",
											}),
										),
									)
							}),
							// The browser is gone: until the next is up, what escapes goes to the console.
							() =>
								Effect.sync(() => {
									logStray = logToConsole
									logExit = exitToConsole
								}),
						)
					}),
				})
			}),
		)
}

export interface RuneSupervisorDefinition {
	/**
	 * Runs `launch` as `supervise` does, until a run quits, Bark is quitting for good (a signal, or the
	 * launcher gone), or the native process keeps crashing.
	 */
	readonly run: <E, R>(
		launch: (restarted: boolean) => Effect.Effect<Outcome, E, R>,
	) => Effect.Effect<ProcessExit | undefined, E, R>
	/** How the run under way quits without asking, saving first, on a signal: until the scope closes. */
	readonly quitsWith: (quit: () => void) => Effect.Effect<void, never, Scope.Scope>
}

/** Keeps the browser up through crashes of its native process, and lets it go on a signal. */
export class RuneSupervisor extends Context.Service<RuneSupervisor, RuneSupervisorDefinition>()(
	"bark/rune/RuneSupervisor",
) {
	static readonly layer = Layer.effect(
		RuneSupervisor,
		Effect.gen(function* () {
			/** Whether Bark is quitting for good: a signal, or the launcher gone. Nothing is started again. */
			let stopping = false
			let quitCurrent: (() => void) | undefined
			const stop = () => {
				stopping = true
				quitCurrent?.()
			}
			const signals = ["SIGTERM", "SIGINT", "disconnect"] as const
			yield* Effect.acquireRelease(
				Effect.sync(() => {
					for (const signal of signals) process.once(signal, stop)
				}),
				() =>
					Effect.sync(() => {
						for (const signal of signals) process.off(signal, stop)
					}),
			)
			const restarts = budget(RESTARTS, RESTART_WINDOW_MS)
			return RuneSupervisor.of({
				run: (launch) =>
					supervise(
						launch,
						(exit, restarting) =>
							Effect.sync(() =>
								console.error(
									describeExit(exit) +
										(restarting
											? "\nStarting Bark's window again."
											: stopping
												? ""
												: "\nIt keeps crashing, so Bark quits."),
								),
							),
						(now) => !stopping && restarts(now),
					),
				quitsWith: (quit) =>
					Effect.acquireRelease(
						Effect.sync(() => {
							quitCurrent = quit
						}),
						() =>
							Effect.sync(() => {
								if (quitCurrent === quit) quitCurrent = undefined
							}),
					),
			})
		}),
	)
}
