import { Effect } from "effect"
import { TestClock } from "effect/testing"
import { expect, it } from "vitest"
import { budget, crashed, describeExit, supervise, type Outcome } from "./Supervisor.ts"

const crash = (code: number | null, signal: NodeJS.Signals | null = null): Outcome => ({
	_tag: "Crashed",
	exit: { code, signal, stderr: ["thread 'main' panicked"] },
})

it("allows three restarts a minute, and more once the oldest is a minute old", () => {
	const allowed = budget(3, 60_000)
	expect([0, 10_000, 20_000, 30_000].map(allowed)).toEqual([true, true, true, false])
	// The one refused is not counted: at a minute after the first, one more is allowed.
	expect(allowed(59_999)).toBe(false)
	expect(allowed(60_000)).toBe(true)
	expect(allowed(60_001)).toBe(false)
})

it("tells a crash from a quit by its signal or exit code", () => {
	expect(crashed({ code: 0, signal: null })).toBe(false)
	expect(crashed({ code: 1, signal: null })).toBe(true)
	expect(crashed({ code: null, signal: "SIGSEGV" })).toBe(true)
})

it("says how the native process went and the last it said", () => {
	expect(describeExit({ code: null, signal: "SIGABRT", stderr: ["boom"] })).toBe(
		"Bark's native process (bark-rune) exited on SIGABRT\nIts last lines:\n  boom",
	)
	expect(describeExit({ code: 3, signal: null, stderr: [] })).toBe(
		"Bark's native process (bark-rune) exited with code 3",
	)
})

it("launches the browser again after a crash, until it quits", async () => {
	const outcomes = [crash(null, "SIGSEGV"), crash(1), { _tag: "Quit" as const }]
	const launches: Array<boolean> = []
	const reports: Array<boolean> = []
	const gaveUp = await Effect.runPromise(
		supervise(
			(restarted) =>
				Effect.sync(() => {
					launches.push(restarted)
					return outcomes.shift() ?? { _tag: "Quit" }
				}),
			(_, restarting) => Effect.sync(() => void reports.push(restarting)),
		),
	)
	expect(gaveUp).toBeUndefined()
	expect(launches).toEqual([false, true, true])
	expect(reports).toEqual([true, true])
})

it("gives up on a native process that keeps crashing, and says so", async () => {
	let launches = 0
	const reports: Array<boolean> = []
	const gaveUp = await Effect.runPromise(
		supervise(
			() =>
				Effect.as(
					Effect.andThen(
						Effect.sync(() => launches++),
						TestClock.adjust("1 second"),
					),
					crash(null, "SIGBUS"),
				),
			(_, restarting) => Effect.sync(() => void reports.push(restarting)),
			budget(3, 60_000),
		).pipe(Effect.provide(TestClock.layer())),
	)
	expect(gaveUp?.signal).toBe("SIGBUS")
	expect(launches).toBe(4)
	expect(reports).toEqual([true, true, true, false])
})
