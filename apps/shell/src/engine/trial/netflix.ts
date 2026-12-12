import { Effect } from "effect"
import { Browser } from "../../browser.ts"

// This interactive check runs only in the standalone WebKit trial. Never inspect credentials,
// profile names or the title being watched. Previews outside the player don't count.
// Netflix localizes paths, for example /it-en/login.
const watchPath = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?watch\/[0-9]+(?:\/|$)/i
const playback = `(() => {
	if (location.origin !== "https://www.netflix.com" || !${watchPath}.test(location.pathname)) return
	const video = Array.from(document.querySelectorAll("video")).find(v => !v.paused && v.videoWidth)
	if (!video) return "Waiting for video"
	const now = video.currentTime
	const previous = globalThis.previousVideoSample
	globalThis.previousVideoSample = {video, now}
	if (!previous || previous.video !== video || now <= previous.now || now - previous.now > 4)
		return "Waiting for playback to advance"
	return video.mediaKeys || video.webkitKeys ? "Playing with MediaKeys" : "Playing without confirmed MediaKeys"
})()`

export const checkNetflix = Effect.gen(function* () {
	const browser = yield* Browser
	let last = ""
	while (true) {
		yield* Effect.sleep("1 second")
		const id = browser.activeTabId()
		const page = id && browser.contentsOf(id)
		if (!page || page.isLoading() || !URL.canParse(page.url())) continue
		const address = new URL(page.url())
		if (address.origin !== "https://www.netflix.com") continue
		const status = watchPath.test(address.pathname)
			? yield* page.runIsolated(941, playback).pipe(Effect.orElseSucceed(() => null))
			: /\/login(?:\/|$)/.test(address.pathname)
				? "Netflix sign-in page loaded"
				: "Waiting for a title"
		if (typeof status !== "string" || status === last) continue
		last = status
		console.log("WebKit ·", status)
		if (status === "Playing with MediaKeys") return
	}
})
