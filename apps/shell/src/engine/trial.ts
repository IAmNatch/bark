import type { Session, View } from "@bark/engine"
import { Context } from "effect"

/** Development only. A single-window host can create a WebKit page alongside its Chromium pages. */
export const EngineTrial = Context.Reference<
	| {
			readonly current: "WebKit" | "Chromium"
			readonly open: (url: string) => void
	  }
	| {
			readonly current: "Hybrid"
			readonly isChromium: (view: View) => boolean
			readonly createWebKit: (session: Session) => View
	  }
	| undefined
>("bark/EngineTrial", { defaultValue: () => undefined })

/** A handoff is a new top-level GET. Never pass local files, internal URLs or embedded credentials. */
export const trialUrl = (value: string) => {
	if (!URL.canParse(value)) return
	const url = new URL(value)
	if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url
}
