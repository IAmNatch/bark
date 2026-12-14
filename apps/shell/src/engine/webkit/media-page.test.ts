import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { sessionAction } from "../portable/media.ts"
import { installMedia } from "./media-page.ts"

type Listener = (event: { readonly target: unknown }) => void

/**
 * A page with just enough of the DOM for the script: media elements, a Media Session and Picture in
 * Picture's events, running the same self-contained source WebKit injects. Timers run when `later` says.
 */
const page = (top = true) => {
	const posts: Array<readonly [string, unknown]> = []
	const documentListeners = new Map<string, Array<Listener>>()
	const timers: Array<() => void> = []
	let clock = 0
	const fire = (type: string, target: unknown) => {
		for (const listener of documentListeners.get(type) ?? []) listener({ target })
	}

	class HTMLMediaElement {
		paused = true
		ended = false
		muted = false
		volume = 1
		isConnected = true
		readonly listeners = new Map<string, Array<() => void>>()
		addEventListener(type: string, listener: () => void) {
			this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
		}
		removeEventListener(type: string, listener: () => void) {
			this.listeners.set(
				type,
				(this.listeners.get(type) ?? []).filter((each) => each !== listener),
			)
		}
		emit(type: string) {
			fire(type, this)
			for (const listener of this.listeners.get(type) ?? []) listener.call(this)
		}
		play() {
			this.paused = false
			this.emit("play")
			return Promise.resolve()
		}
		pause() {
			this.paused = true
			this.emit("pause")
		}
	}
	class HTMLVideoElement extends HTMLMediaElement {}
	class MediaSession {
		#metadata: MediaMetadataInit | null = null
		#state = "none"
		get metadata() {
			return this.#metadata
		}
		set metadata(value: MediaMetadataInit | null) {
			this.#metadata = value
		}
		get playbackState() {
			return this.#state
		}
		set playbackState(value: string) {
			this.#state = value
		}
		setActionHandler(_action: MediaSessionAction, _handler: MediaSessionActionHandler | null) {}
	}
	let exits = 0
	class Document {
		pictureInPictureElement = null
		exitPictureInPicture() {
			exits++
			return Promise.resolve()
		}
		addEventListener(type: string, listener: Listener) {
			documentListeners.set(type, [...(documentListeners.get(type) ?? []), listener])
		}
	}
	const session = new MediaSession()
	const document = new Document()
	const window: Record<PropertyKey, unknown> = {}
	window.top = top ? window : {}
	runInNewContext(`(${installMedia.toString()})()(post)`, {
		window,
		document,
		Document,
		HTMLMediaElement,
		HTMLVideoElement,
		MediaSession,
		navigator: { mediaSession: session },
		performance: { now: () => clock },
		setTimeout: (run: () => void) => timers.push(run),
		queueMicrotask,
		post: (channel: string, payload: unknown) => posts.push([channel, payload]),
	})
	const act = (action: string) => {
		const run = window[Symbol.for("bark.mediaAction")]
		if (typeof run === "function") run(action)
	}
	const later = (ms = 0) => {
		clock += ms
		for (const run of timers.splice(0)) run()
	}
	return {
		posts,
		session,
		document,
		act,
		later,
		fire,
		exits: () => exits,
		audio: () => new HTMLMediaElement(),
		video: () => new HTMLVideoElement(),
	}
}

/** Lets the script's queued report go. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe("The media page script", () => {
	it("reports the Media Session, and runs the player's buttons through the page's handlers", async () => {
		const { posts, session, act } = page()
		const heard: Array<string> = []
		session.metadata = {
			title: "Song",
			artist: "Band",
			album: "Record",
			artwork: [
				{ src: "https://art.example/small.png", sizes: "96x96" },
				{ src: "https://art.example/large.png", sizes: "512x512" },
			],
		}
		session.playbackState = "playing"
		session.setActionHandler("nexttrack", () => heard.push("next"))
		await settle()
		expect(posts).toEqual([
			[
				"media",
				{
					title: "Song",
					artist: "Band",
					album: "Record",
					artwork: "https://art.example/large.png",
					playing: true,
					canPlay: false,
					canPause: false,
					canPrevious: false,
					canNext: true,
				},
			],
		])
		act("nexttrack")
		act("rewind")
		expect(heard).toEqual(["next"])
	})

	it("pauses and plays again what sounds, without handlers, leaving a muted clip alone", async () => {
		const { posts, act, audio } = page()
		const song = audio()
		const clip = audio()
		clip.muted = true
		await song.play()
		await clip.play()
		await settle()
		expect(posts.at(-1)).toMatchObject(["media", { playing: true, title: "" }])
		act("pause")
		expect([song.paused, clip.paused]).toEqual([true, false])
		await settle()
		expect(posts.at(-1)).toMatchObject(["media", { playing: false }])
		act("play")
		expect(song.paused).toBe(false)
	})

	it("reports nothing of a frame inside the page", async () => {
		const { posts, session, audio } = page(false)
		session.playbackState = "playing"
		await audio().play()
		await settle()
		expect(posts).toEqual([])
	})

	it("says a video went back to its tab only when it left Picture in Picture still playing", async () => {
		const { posts, document, video, fire, later } = page(false)
		const shown = video()
		await shown.play()
		fire("leavepictureinpicture", shown)
		later(250)
		expect(posts).toEqual([["backToTab", undefined]])
		// The close button pauses it.
		fire("leavepictureinpicture", shown)
		shown.pause()
		later(250)
		expect(posts).toHaveLength(1)
		// A script took it out.
		await shown.play()
		await document.exitPictureInPicture()
		fire("leavepictureinpicture", shown)
		later(250)
		expect(posts).toHaveLength(1)
	})
})

describe("sessionAction", () => {
	it("names each of the player's buttons as the Media Session does", () => {
		expect((["Play", "Pause", "PreviousTrack", "NextTrack"] as const).map(sessionAction)).toEqual([
			"play",
			"pause",
			"previoustrack",
			"nexttrack",
		])
	})
})
