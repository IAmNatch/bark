/**
 * Whether a Chromium page is heard, from inside it, for its tab's sound indicator: what WebKit's pages say
 * from `_isPlayingAudio`. CEF tells only an `AudioHandler` that a page plays, and one takes the sound from
 * the speakers, so each frame says whether a media element of its own is playing with its sound on, through
 * the media player's binding (`engine.ts`), and `bark-chromium` counts a page heard while any frame of its
 * document is (`sound.rs`). Web Audio is not heard this way: a page that plays only through an
 * `AudioContext` shows no sound.
 *
 * BOUNDARY: a page can call the binding itself, so `sound.rs` takes from it only a frame's name and a flag.
 */

/** What the frame tells `bark-chromium`: its own name for itself, and whether it is heard. */
type Post = (channel: "sound", payload: { readonly frame: string; readonly audible: boolean }) => void

/** Chromium's media script runs this function by source at document start. Keep it self-contained. */
export const installSound = () => (post: Post) => {
	/** The frame's name for itself, apart from every other frame's of the page. */
	const frame = Math.random().toString(36).slice(2) + performance.now().toString(36)
	/** The media elements of the frame that played, in the document or not (`new Audio()`). */
	const elements = new Set<HTMLMediaElement>()
	let audible = false
	let watch: ReturnType<typeof setInterval> | undefined

	/** Playing with its sound on. */
	const sounding = (element: HTMLMediaElement) =>
		!element.paused && !element.ended && !element.muted && element.volume > 0

	const tell = (now: boolean) => {
		if (now === audible) return
		audible = now
		post("sound", { frame, audible })
		// While heard, it is looked at now and then too: an element can stop without saying so.
		if (audible && watch === undefined) watch = setInterval(check, 1000)
		if (!audible && watch !== undefined) {
			clearInterval(watch)
			watch = undefined
		}
	}
	function check() {
		let heard = false
		for (const element of elements) {
			if (!element.isConnected && (element.paused || element.ended)) forget(element)
			else if (!heard && sounding(element)) heard = true
		}
		tell(heard)
	}

	const EVENTS = ["play", "playing", "pause", "ended", "volumechange", "emptied"]
	const forget = (element: HTMLMediaElement) => {
		elements.delete(element)
		for (const type of EVENTS) element.removeEventListener(type, check)
	}
	/** Keeps the element, heard by its own events whether or not it is in the document. */
	const keep = (element: HTMLMediaElement) => {
		if (elements.has(element)) return
		elements.add(element)
		for (const type of EVENTS) element.addEventListener(type, check)
	}
	// Media events don't bubble, but a capturing listener on the document hears those in it.
	for (const type of EVENTS)
		document.addEventListener(
			type,
			(event) => {
				if (!(event.target instanceof HTMLMediaElement)) return
				keep(event.target)
				check()
			},
			true,
		)
	const play = HTMLMediaElement.prototype.play
	HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
		keep(this)
		return play.call(this)
	}
	// The frame's document goes: it is heard no more. Back from the cache, it is looked at again.
	window.addEventListener("pagehide", () => tell(false))
	window.addEventListener("pageshow", check)
}
