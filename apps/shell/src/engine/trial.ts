import type { PageHistory, Session, SessionFailed, View } from "@bark/engine"
import { Context, type Effect } from "effect"

/** Another engine beside the main one: separate trial windows, or WebKit pages in the same window. */
export const EngineTrial = Context.Reference<
	| {
			readonly current: "WebKit" | "Chromium"
			readonly open: (url: string) => void
	  }
	| {
			readonly current: "Hybrid"
			readonly isChromium: (view: View) => boolean
			readonly createWebKit: (session: Session) => View
			/**
			 * Copies the cookies the URL's host would get from the other engine into `to`'s: every one,
			 * replacing those `to` has (`Replace`), or only those it has none of (`Fill`).
			 */
			readonly carryCookies: (
				session: Session,
				url: string,
				to: "WebKit" | "Chromium",
				mode: "Replace" | "Fill",
			) => Effect.Effect<void, SessionFailed>
	  }
	| undefined
>("bark/EngineTrial", { defaultValue: () => undefined })

/** A handoff is a new top-level GET. Never pass local files, internal URLs or embedded credentials. */
export const trialUrl = (value: string) => {
	if (!URL.canParse(value)) return
	const url = new URL(value)
	if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url
}

/** Carry safe top-level URLs and titles only. A site rule can start a new navigation mid-history. */
export const switchedHistory = (history: PageHistory | null, destination: string): PageHistory | null => {
	if (!history || !trialUrl(destination)) return null
	const { entries, index } = history
	const current = entries[index]
	if (!current) return null
	const same = current.url === destination
	const retained = same ? entries : entries.slice(0, index + 1)
	if (!retained.every((entry) => trialUrl(entry.url))) return null
	const urls = retained.map(({ url, title }) => ({ url, title }))
	if (!same) urls.push({ url: destination, title: "" })
	return urls.length > 1 ? { index: same ? index : urls.length - 1, entries: urls } : null
}
