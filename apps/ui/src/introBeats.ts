/** Seconds from the start of playback. Welcome and Replay Intro share the audio cue and reveal. */
export const INTRO_BEATS = {
	/** Both tracks start playing after the cover is ready. */
	dot: 0.3,
	/** The complete mark hops during Replay Intro. */
	ear: 1.15,
	/** Colour floods the paper behind it. */
	bloom: 1.57,
	/** The name rises under the mark. */
	wordmark: 1.9,
	/** The window starts to open through the dog's eye. */
	reveal: 2.6,
	/** The first-run ribbon settles and the invitation takes the place of the mark. */
	invitation: 5.13,
	/** How long the opening takes. */
	revealLength: 0.8,
} as const
