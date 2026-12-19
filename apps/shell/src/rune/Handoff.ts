/**
 * The new Bark after Restart to Update: its window opens where the old one was, under the old one's last
 * frame (`Handoff.swift`), which ripples away once the selected tab has drawn. Only the first native process
 * of the app opens behind it; one started again after a crash opens as any does.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { hexOfHsl, type BrowserState } from "@bark/protocol"
import { shownTheme, themeTokens } from "@bark/ui/theme"
import { Context, Effect, Layer, Schedule } from "effect"
import { RunePlatform } from "./Platform.ts"

/** The longest the frame waits for the selected tab, which may be slow to load, before it goes anyway. */
const DRAWN_WAIT = "2500 millis"
/** A loaded page draws in the frame after it says so. */
const SETTLE = "120 millis"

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
		}),
	)
}

/** The ripple's light: the shown profile's accent, as its theme draws it. */
export const revealAccent = (state: BrowserState) => hexOfHsl(themeTokens(shownTheme(state).backdrop).accent)

/**
 * Done once the selected tab has drawn: its page has an address (skipping Chromium's initial `about:blank`
 * when restoring a real page) and has stopped loading, or it has taken `DRAWN_WAIT`. A window with no tab
 * to show is drawn as it is.
 */
export const selectedTabDrawn = (
	page: () => { url: () => string; isLoading: () => boolean } | undefined,
	expectsWebPage: () => boolean = () => false,
) =>
	Effect.sync(() => {
		const shown = page()
		if (shown === undefined) return true
		const url = shown.url()
		if (url === "" || (url === "about:blank" && expectsWebPage())) return false
		return !shown.isLoading()
	}).pipe(
		Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: Boolean }),
		Effect.timeoutOrElse({ duration: DRAWN_WAIT, orElse: () => Effect.succeed(true) }),
		Effect.andThen(Effect.sleep(SETTLE)),
	)
