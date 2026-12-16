import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { ANSWER_WITHIN_MS, installWidevine, WIDEVINE_KEY_SYSTEMS } from "./widevine-page.ts"

type Listener = (event: { readonly messageType?: string }) => void

/**
 * A frame with just enough Encrypted Media Extensions for the script, running the same self-contained
 * source Chromium's pages get. A licence of "good" makes a usable key, any other is refused; timers run when
 * `later` says.
 */
const frame = (keySystems: ReadonlyArray<string> = WIDEVINE_KEY_SYSTEMS) => {
	const posts: Array<readonly [string, { readonly reason: string }]> = []
	const timers: Array<{ readonly at: number; readonly run: () => void }> = []
	let clock = 0

	class MediaKeySession {
		readonly listeners = new Map<string, Array<Listener>>()
		keyStatuses = new Map<string, string>()
		#close: () => void = () => {}
		readonly closed = new Promise<void>((resolve) => {
			this.#close = resolve
		})
		addEventListener(type: string, listener: Listener) {
			this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
		}
		emit(type: string, event: { readonly messageType?: string } = {}) {
			for (const listener of this.listeners.get(type) ?? []) listener(event)
		}
		/** The CDM asks for a licence, or for something else first (`individualization-request`). */
		request(messageType = "license-request") {
			this.emit("message", { messageType })
		}
		update(licence: string) {
			if (licence !== "good") return Promise.reject(new Error("refused"))
			this.statuses("usable")
			return Promise.resolve()
		}
		statuses(...statuses: Array<string>) {
			this.keyStatuses = new Map(statuses.map((status, index) => [String(index), status]))
			this.emit("keystatuseschange")
		}
		close() {
			this.#close()
			return this.closed
		}
	}
	class MediaKeys {
		createSession() {
			return new MediaKeySession()
		}
	}
	class MediaKeySystemAccess {
		constructor(readonly keySystem: string) {}
		createMediaKeys() {
			return Promise.resolve(new MediaKeys())
		}
	}
	class HTMLMediaElement {
		setMediaKeys(_keys: MediaKeys | null) {
			return Promise.resolve()
		}
	}
	const context = {
		MediaKeySystemAccess,
		MediaKeys,
		MediaKeySession,
		HTMLMediaElement,
		post: (channel: string, payload: { readonly reason: string }) => posts.push([channel, payload]),
		setTimeout: (run: () => void, ms: number) => timers.push({ at: clock + ms, run }),
	}
	runInNewContext(
		`(${installWidevine.toString()})(${JSON.stringify(keySystems)}, ${ANSWER_WITHIN_MS})(post)`,
		context,
	)
	const settle = () => new Promise((resolve) => setImmediate(resolve))
	return {
		/** What the frame told the shell. */
		posts,
		reasons: () => posts.map(([, payload]) => payload.reason),
		/** A player's keys of `keySystem`, given to an element unless `attached` is false, and a session. */
		play: async (keySystem = "com.widevine.alpha", attached = true) => {
			const element = new HTMLMediaElement()
			const keys = await new MediaKeySystemAccess(keySystem).createMediaKeys()
			if (attached) await element.setMediaKeys(keys)
			const session = keys.createSession()
			await settle()
			return Object.assign(session, { element, keys })
		},
		later: async (ms: number) => {
			clock += ms
			for (const timer of timers.filter(({ at }) => at <= clock)) {
				timers.splice(timers.indexOf(timer), 1)
				timer.run()
			}
			await settle()
		},
		settle,
	}
}

describe("Widevine that fails, in a Chromium frame", () => {
	it("tells of a licence refused", async () => {
		const page = frame()
		const session = await page.play()
		session.request()
		await session.update("not a licence").catch(() => {})
		await page.settle()
		expect(page.posts).toEqual([["widevine", { reason: "Refused" }]])
	})

	it("says nothing of a licence that works, or of keys only asked for", async () => {
		const page = frame()
		const session = await page.play()
		session.request()
		await session.update("good")
		await page.later(ANSWER_WITHIN_MS * 2)
		await page.play("com.widevine.alpha", false)
		expect(page.posts).toEqual([])
	})

	it("tells of keys that all came back unusable, and not of one usable among them", async () => {
		const page = frame()
		const restricted = await page.play()
		restricted.statuses("output-restricted", "internal-error")
		const someUsable = await page.play()
		someUsable.statuses("output-restricted", "usable")
		expect(page.reasons()).toEqual(["Restricted"])
	})

	it("tells of a licence request unanswered for ten seconds, and not of one answered in time", async () => {
		const page = frame()
		const unanswered = await page.play()
		unanswered.request()
		const answered = await page.play()
		answered.request()
		await page.later(ANSWER_WITHIN_MS - 1)
		await answered.update("good")
		expect(page.posts).toEqual([])
		await page.later(1)
		expect(page.reasons()).toEqual(["Unanswered"])
	})

	it("tells of a session the page closed before its licence came, as SoundCloud's player does", async () => {
		const page = frame()
		const session = await page.play()
		session.request()
		await session.close()
		await page.settle()
		await page.later(ANSWER_WITHIN_MS)
		expect(page.reasons()).toEqual(["Closed"])
	})

	it("says nothing of a session closed unanswered once a licence worked in the frame: a track skipped", async () => {
		const page = frame()
		const first = await page.play()
		first.request()
		await first.update("good")
		const skipped = await page.play()
		skipped.request()
		await skipped.close()
		await page.settle()
		expect(page.posts).toEqual([])
	})

	it("says nothing of keys no element plays", async () => {
		const page = frame()
		const session = await page.play("com.widevine.alpha", false)
		session.request()
		await session.update("bad").catch(() => {})
		session.statuses("internal-error")
		await page.later(ANSWER_WITHIN_MS)
		expect(page.posts).toEqual([])
	})

	it("watches only Widevine", async () => {
		const page = frame()
		const session = await page.play("org.w3.clearkey")
		session.request()
		await session.update("bad").catch(() => {})
		await page.settle()
		expect(page.posts).toEqual([])
	})

	it("tells once a session", async () => {
		const page = frame()
		const session = await page.play()
		session.request()
		await session.update("bad").catch(() => {})
		await page.settle()
		session.statuses("output-restricted")
		await page.later(ANSWER_WITHIN_MS)
		expect(page.reasons()).toEqual(["Refused"])
	})

	it("tells of SoundCloud's exact give-up: keys off the element, then the session closed", async () => {
		const page = frame()
		const session = await page.play()
		session.request()
		await session.element.setMediaKeys(null)
		await session.close()
		await page.settle()
		expect(page.reasons()).toEqual(["Closed"])
	})

	it("counts keys given to an element after the session was made", async () => {
		const page = frame()
		const session = await page.play("com.widevine.alpha", false)
		await session.element.setMediaKeys(session.keys)
		session.request()
		await session.update("bad").catch(() => {})
		await page.settle()
		expect(page.reasons()).toEqual(["Refused"])
	})

	it("takes no answered certificate for a licence: a refusal after it and a close still tell", async () => {
		const page = frame()
		const session = await page.play()
		session.request("individualization-request")
		await session.update("good")
		session.request()
		await session.close()
		await page.settle()
		expect(page.reasons()).toEqual(["Closed"])
	})

	it("watches the key systems it is given: Clear Key, for the smoke run", async () => {
		const page = frame(["com.widevine", "org.w3.clearkey"])
		const session = await page.play("org.w3.clearkey")
		session.request()
		await session.update("bad").catch(() => {})
		await page.settle()
		expect(page.reasons()).toEqual(["Refused"])
	})
})
