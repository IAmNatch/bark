import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { installSound } from "./sound-page.ts"

type Listener = (event: { readonly target: unknown }) => void

/**
 * A frame with just enough of the DOM for the script: media elements whose events reach the document's
 * capturing listeners while they are in it, running the same self-contained source Chromium injects.
 */
const frame = () => {
	const posts: Array<{ readonly frame: string; readonly audible: boolean }> = []
	const documentListeners = new Map<string, Array<Listener>>()
	const windowListeners = new Map<string, Array<() => void>>()
	const intervals = new Set<() => void>()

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
			if (this.isConnected)
				for (const listener of documentListeners.get(type) ?? []) listener({ target: this })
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
	runInNewContext(`(${installSound.toString()})()(post)`, {
		document: {
			addEventListener: (type: string, listener: Listener) =>
				documentListeners.set(type, [...(documentListeners.get(type) ?? []), listener]),
		},
		window: {
			addEventListener: (type: string, listener: () => void) =>
				windowListeners.set(type, [...(windowListeners.get(type) ?? []), listener]),
		},
		HTMLMediaElement,
		performance: { now: () => 1 },
		setInterval: (run: () => void) => {
			intervals.add(run)
			return run
		},
		clearInterval: (run: () => void) => intervals.delete(run),
		post: (channel: string, payload: { readonly frame: string; readonly audible: boolean }) => {
			expect(channel).toBe("sound")
			posts.push(payload)
		},
	})
	return {
		heard: () => posts.map((each) => each.audible),
		names: () => new Set(posts.map((each) => each.frame)),
		element: () => new HTMLMediaElement(),
		tick: () => [...intervals].forEach((run) => run()),
		watching: () => intervals.size,
		leave: () => windowListeners.get("pagehide")?.forEach((run) => run()),
	}
}

describe("The sound page script", () => {
	it("says the frame is heard while a media element plays with its sound on, once each way", async () => {
		const { heard, names, element, watching } = frame()
		const video = element()
		await video.play()
		await element().play()
		expect(heard()).toEqual([true])
		expect(watching()).toBe(1)
		video.muted = true
		video.emit("volumechange")
		// Another element still plays.
		expect(heard()).toEqual([true])
		expect(names().size).toBe(1)
	})

	it("is silent while what plays is muted, turned down or paused", async () => {
		const { heard, element, watching } = frame()
		const video = element()
		video.muted = true
		await video.play()
		expect(heard()).toEqual([])
		video.muted = false
		video.emit("volumechange")
		video.volume = 0
		video.emit("volumechange")
		video.volume = 1
		video.emit("volumechange")
		video.pause()
		expect(heard()).toEqual([true, false, true, false])
		expect(watching()).toBe(0)
	})

	it("hears an element outside the document, and one that stops without saying so", async () => {
		const { heard, element, tick } = frame()
		const audio = element()
		audio.isConnected = false
		await audio.play()
		expect(heard()).toEqual([true])
		audio.ended = true
		tick()
		expect(heard()).toEqual([true, false])
	})

	it("is silent once its document goes", async () => {
		const { heard, element, leave } = frame()
		await element().play()
		leave()
		expect(heard()).toEqual([true, false])
	})
})
