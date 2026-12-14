import { Match } from "effect"
import type { MediaAction } from "@bark/protocol"

/** The player's buttons, as the Media Session names their actions: what `mediaAction` sends the page. */
export const sessionAction = (action: MediaAction) =>
	Match.value(action).pipe(
		Match.when("Play", () => "play" as const),
		Match.when("Pause", () => "pause" as const),
		Match.when("PreviousTrack", () => "previoustrack" as const),
		Match.when("NextTrack", () => "nexttrack" as const),
		Match.exhaustive,
	)
