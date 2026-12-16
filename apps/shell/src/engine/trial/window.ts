import { DEFAULT_PROFILE_ID } from "@bark/protocol"
import { Effect } from "effect"
import { Browser } from "../../browser.ts"
import { headless } from "../../env.ts"
import { webAddress } from "../../web-address.ts"

export const smoke = process.env.BARK_TRIAL_SMOKE === "1"

export const acceptPages = (initialUrl?: string) =>
	Effect.gen(function* () {
		const browser = yield* Browser
		let first = true
		// BOUNDARY: the launcher forwards only HTTP(S) addresses, never arbitrary shell commands.
		const receive = (value: unknown) => {
			if (typeof value !== "string") return
			const url = webAddress(value)
			if (!url || browser.window.isDestroyed()) return
			browser.run({ _tag: "SelectProfile", id: DEFAULT_PROFILE_ID })
			if (browser.state().activeProfileId !== DEFAULT_PROFILE_ID) return
			browser.run({ _tag: "CloseOverlay" })
			const id = browser.activeTabId()
			const initial = first && id ? browser.contentsOf(id) : undefined
			if (initial && (!initial.url() || initial.url() === "about:blank")) initial.load(url.href)
			else browser.openTab(url.href, true, "Today")
			first = false
			if (!smoke && !headless) browser.window.activate()
		}
		if (initialUrl) return receive(initialUrl)
		yield* Effect.acquireRelease(
			Effect.sync(() => process.on("message", receive)),
			() => Effect.sync(() => process.off("message", receive)),
		)
		process.send?.("ready")
	})
