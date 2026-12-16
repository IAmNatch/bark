/**
 * Whether Widevine fails in a Chromium page, from inside it, for the shell to move the site to WebKit,
 * whose FairPlay the services that refuse Bark's Chromium all serve (`docs/media.md`). Chromium's media
 * script runs it in every frame of the page's process before the page's own scripts (`engine.ts`), and
 * it tells the shell through the media player's binding. A player frame of another site runs in another
 * process, which the script does not reach, so its failure is not seen.
 *
 * It wraps the Encrypted Media Extensions a player goes through, and counts only playback that fails: keys
 * of a watched key system that a `<video>` or `<audio>` element was given (`setMediaKeys`), and then
 * - the licence refused (`MediaKeySession.update` rejected),
 * - every key `output-restricted` or `internal-error`,
 * - a licence request (`message`) unanswered for `answerWithin` while the session stays open, or
 * - the session closed before its licence came, while no licence had worked in the frame yet: SoundCloud's
 *   player, refused with a 403 it never hands the session, takes the keys off its `<audio>`, closes the
 *   session and tries the next track (Cra #1447).
 *
 * A page that only asks for the key system (as fingerprinting scripts do), a session no element plays, and
 * a film that plays (one usable key is enough) tell nothing. Each session tells once. After Cra's
 * `WidevineSignal`.
 *
 * BOUNDARY: a page can call the binding itself, so the shell decodes what it says with `WidevineFailure`.
 */
import type { WidevineFailureReason } from "@bark/protocol"

/** What the frame tells the shell: how a session's Widevine failed. */
type Post = (channel: "widevine", payload: { readonly reason: WidevineFailureReason }) => void

/** The key systems whose failures move a site: Widevine's, by prefix. */
export const WIDEVINE_KEY_SYSTEMS: ReadonlyArray<string> = ["com.widevine"]

/** How long a licence request may go unanswered before it counts as refused, in milliseconds. */
export const ANSWER_WITHIN_MS = 10_000

/**
 * Chromium's media script runs this function by source at document start, with the key systems to watch
 * and how long a licence may take. Keep it self-contained.
 */
export const installWidevine = (keySystems: ReadonlyArray<string>, answerWithin: number) => (post: Post) => {
	// Encrypted Media Extensions are only in a secure context's frames.
	if (!("MediaKeys" in globalThis) || !("MediaKeySystemAccess" in globalThis)) return
	const watches = (keySystem: string) => keySystems.some((prefix) => keySystem.startsWith(prefix))
	/** MediaKeys of a watched key system. */
	const watched = new WeakSet<MediaKeys>()
	/** Of those, the ones a media element was given: keys no element plays tell nothing. */
	const attached = new WeakSet<MediaKeys>()
	/** Each watched session's keys, and its licence requests asked and answered. */
	const sessions = new WeakMap<
		MediaKeySession,
		{ readonly keys: MediaKeys; asked: number; answered: number; closed: boolean }
	>()
	const told = new WeakSet<MediaKeySession>()
	/** A licence worked in this frame: a session closed unanswered after that is a track skipped. */
	let licensed = false

	const fail = (session: MediaKeySession, reason: WidevineFailureReason) => {
		const known = sessions.get(session)
		if (known === undefined || !attached.has(known.keys) || told.has(session)) return
		told.add(session)
		post("widevine", { reason })
	}
	const ignore = () => {}

	// Known by its own key system: Shaka Player gets its access from `navigator.mediaCapabilities`, never
	// from `requestMediaKeySystemAccess`.
	const createMediaKeys = MediaKeySystemAccess.prototype.createMediaKeys
	MediaKeySystemAccess.prototype.createMediaKeys = function (this: MediaKeySystemAccess) {
		const made = createMediaKeys.call(this)
		try {
			if (watches(this.keySystem)) made.then((keys) => watched.add(keys), ignore)
		} catch {
			// Not an access: `createMediaKeys` has refused it already.
		}
		return made
	}
	const setMediaKeys = HTMLMediaElement.prototype.setMediaKeys
	HTMLMediaElement.prototype.setMediaKeys = function (this: HTMLMediaElement, keys: MediaKeys | null) {
		if (keys !== null && watched.has(keys)) attached.add(keys)
		return setMediaKeys.call(this, keys)
	}
	const createSession = MediaKeys.prototype.createSession
	MediaKeys.prototype.createSession = function (this: MediaKeys, sessionType?: MediaKeySessionType) {
		const session = createSession.call(this, sessionType)
		if (!watched.has(this)) return session
		const known = { keys: this, asked: 0, answered: 0, closed: false }
		sessions.set(session, known)
		session.closed.then(() => {
			known.closed = true
			if (!licensed && known.answered < known.asked) fail(session, "Closed")
		}, ignore)
		session.addEventListener("message", (event) => {
			if (event.messageType !== "license-request") return
			const mine = ++known.asked
			setTimeout(() => {
				if (!known.closed && known.answered < mine) fail(session, "Unanswered")
			}, answerWithin)
		})
		session.addEventListener("keystatuseschange", () => {
			const statuses: Array<MediaKeyStatus> = []
			session.keyStatuses.forEach((status) => statuses.push(status))
			if (
				statuses.length > 0 &&
				statuses.every((status) => status === "output-restricted" || status === "internal-error")
			)
				fail(session, "Restricted")
		})
		return session
	}
	const update = MediaKeySession.prototype.update
	MediaKeySession.prototype.update = function (this: MediaKeySession, response: BufferSource) {
		const known = sessions.get(this)
		if (known !== undefined) known.answered = known.asked
		const updated = update.call(this, response)
		if (known !== undefined)
			updated.then(
				() => {
					// A server certificate or an individualization answered is no licence.
					if (known.asked > 0) licensed = true
				},
				() => fail(this, "Refused"),
			)
		return updated
	}
}
