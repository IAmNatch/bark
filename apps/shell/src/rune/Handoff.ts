/**
 * The new Bark after Restart to Update: its window opens where the old one was, under the old one's last
 * frame (`Handoff.swift`), which fades once the shell can take input. Only the first native process
 * of the app opens behind it; one started again after a crash opens as any does.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { Context, Effect, Layer } from "effect"
import { RunePlatform } from "./Platform.ts"

export class RuneHandoff extends Context.Service<
	RuneHandoff,
	{
		/** The folder of an update's handoff, for the native process that opens behind it: given once. */
		readonly take: () => string | undefined
	}
>()("bark/rune/RuneHandoff") {
	static readonly layer = Layer.effect(
		RuneHandoff,
		Effect.gen(function* () {
			const { handoff } = yield* RunePlatform
			return takeHandoff(handoff)
		}),
	)
}

export const takeHandoff = (handoff: string | undefined) => {
	// Only a frame the stand-in is showing (its `held` file) is one this launch opens behind: one a
	// restart kept and then did without is left. The native side reads it, and leaves an old one
	// (`Handed.freshFor`) unshown.
	let pending =
		handoff !== undefined &&
		existsSync(join(handoff, "handoff.json")) &&
		existsSync(join(handoff, "held"))
			? handoff
			: undefined
	return RuneHandoff.of({
		take: () => {
			const dir = pending
			pending = undefined
			return dir
		},
	})
}
