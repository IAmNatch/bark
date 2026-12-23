/**
 * The new Bark after Restart to Update: its window opens where the old one was, under the old one's last
 * frame (`Handoff.swift`), which fades once the shell can take input. Only the first native process
 * of the app opens behind it; one started again after a crash opens as any does.
 *
 * The old one's stand-in opens it before the old one has quit, so it starts while that saves and goes, and
 * waits only for the profile (`ProfileLock`). A quit called off meanwhile takes the folder with it.
 */
import { existsSync, rmSync, statSync } from "node:fs"
import { join } from "node:path"
import { Context, Effect, Layer } from "effect"
import { RunePlatform } from "./Platform.ts"

/** How old, in milliseconds, a restart's mark may be: one left by a restart that went wrong is no handoff. */
const FRESH_FOR = 120_000

export class RuneHandoff extends Context.Service<
	RuneHandoff,
	{
		/** The folder of an update's handoff, for the native process that opens behind it: given once. */
		readonly take: () => string | undefined
		/** This Bark was opened by an update's restart: the one it replaces may still have the profile. */
		readonly opened: boolean
		/** The restart that opened this Bark was called off: the one it was to replace stays. */
		readonly calledOff: () => boolean
		/** This Bark cannot take over: the old one's last frame goes, so what is under it is seen. */
		readonly giveUp: () => void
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

/** Whether a restart has just opened the new Bark: its stand-in says so (`opening`) before it does. */
const openedNow = (handoff: string) => {
	const mark = statSync(join(handoff, "opening"), { throwIfNoEntry: false })
	return mark !== undefined && Date.now() - mark.mtimeMs < FRESH_FOR
}

export const takeHandoff = (handoff: string | undefined) => {
	const opened = handoff !== undefined && openedNow(handoff)
	let pending = opened ? handoff : undefined
	return RuneHandoff.of({
		take: () => {
			const dir = pending
			pending = undefined
			return dir
		},
		opened,
		calledOff: () => opened && !existsSync(handoff),
		giveUp: () => {
			if (opened) rmSync(handoff, { recursive: true, force: true })
		},
	})
}
