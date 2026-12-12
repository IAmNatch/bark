import { Effect } from "effect"
import { Browser } from "../../browser.ts"

// Require the demo to confirm its license, and count frames actually presented after that.
// An EME capability check or a moving clock alone can both give a false positive.
const sample = `(() => {
	if (location.origin !== "https://www.ezdrm.com") return "Waiting for EZDRM"
	const video = document.querySelector("video")
	if (!video) return "Waiting for the player"
	if (video.error) return "Error: video failed with code " + video.error.code
	const report = document.body.innerText
	if (report.includes("No DRM supported")) return "Error: demo did not select FairPlay"
	if (!report.includes("License Acquired") || !report.includes("Detecting Apple FairPlay"))
		return "Waiting for a FairPlay license"
	if (!video.webkitKeys && !video.mediaKeys) return "Waiting for keys"
	if (globalThis.probe?.video !== video) {
		video.scrollIntoView({block: "center"})
		video.muted = true
		const probe = globalThis.probe = {video, frames: 0, start: video.currentTime}
		video.requestVideoFrameCallback(function count() {
			if (++probe.frames < 120) video.requestVideoFrameCallback(count)
		})
		video.play().catch(e => probe.error = e.name)
	}
	const {start, frames, error} = globalThis.probe
	if (error) return "Error: " + error
	const elapsed = video.currentTime - start
	if (video.paused || frames < 60 || elapsed < 5) return "License acquired, waiting for frames"
	return "Playing " + video.videoWidth + "x" + video.videoHeight + " · " + frames +
		" frame callbacks · " + elapsed.toFixed(1) + " seconds"
})()`

export const checkFairPlay = Effect.gen(function* () {
	const browser = yield* Browser
	let last = ""
	while (true) {
		yield* Effect.sleep(500)
		const id = browser.activeTabId()
		const page = id && browser.contentsOf(id)
		if (!page || !page.url().startsWith("https://www.ezdrm.com/")) continue
		const status = yield* page.runIsolated(942, sample)
		if (typeof status !== "string" || status === last) continue
		last = status
		console.log("WebKit ·", status)
		if (status.startsWith("Error:")) return yield* Effect.die(status)
		if (status.startsWith("Playing ")) return
	}
}).pipe(Effect.timeout("45 seconds"))
