/**
 * Plays the intro's sound in time with the animation it belongs to (`Intro.ts`), and lets it go quietly
 * when the intro is skipped.
 *
 * The sound is `public/intro.mp3`: "Startup sound computer" by xkeril, from
 * https://freesound.org/people/xkeril/sounds/827123/, which its author put in the public domain (CC0).
 */
import { Effect, Layer } from "effect"
import { IntroSound } from "../IntroSound.ts"
/** The file's name, next to `index.html`. */
const SOUND_FILE = "intro.mp3"

/** How long a skipped intro's sound takes to fade: quick, and without the tick a cut would make. */
const FADE_MS = 300

export const soundLayer = Layer.effect(
	IntroSound,
	Effect.sync(() => {
		// Made with the page and told to load, so it is ready to sound the moment it is asked to.
		const audio = new Audio(SOUND_FILE)
		audio.preload = "auto"
		let fading: number | undefined

		const settle = () => {
			if (fading !== undefined) cancelAnimationFrame(fading)
			fading = undefined
		}

		return {
			/** Starts the sound from its beginning. */
			play: Effect.sync(() => {
				settle()
				audio.volume = 1
				audio.currentTime = 0
			}).pipe(
				// It may be refused, or the file missing: the intro is then silent, and no worse for it.
				Effect.andThen(Effect.tryPromise(() => audio.play())),
				Effect.ignore,
			),
			fade: Effect.sync(() => {
				settle()
				const began = performance.now()
				const quieten = (now: number) => {
					const left = 1 - (now - began) / FADE_MS
					if (left <= 0) {
						fading = undefined
						audio.pause()
						return
					}
					// Squared, as loudness is heard: the fade sounds even from start to end.
					audio.volume = left * left
					fading = requestAnimationFrame(quieten)
				}
				fading = requestAnimationFrame(quieten)
			}),
		}
	}),
)
