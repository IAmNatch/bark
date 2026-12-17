import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { ask, newToken, tabIdsFiles } from "./tab-ids.ts"

/** What the worker is sent: a token from a content script, or a list to resolve from another extension. */
type Message =
	| { readonly bark: "tab"; readonly token: string }
	| { readonly bark: "resolve"; readonly tokens: ReadonlyArray<string> }
/** Who Chrome says sent it: a tab's frame, or another extension. */
interface Sender {
	readonly tab?: { readonly id: number }
	readonly frameId?: number
}
type Listener = (
	message: Message,
	sender: Sender,
	reply: (answer: Record<string, number>) => void,
) => boolean | undefined

/** Bark's own extension's worker, run with the parts of `chrome` it uses, and what calls it as Chrome would. */
const worker = () => {
	const internal: Array<Listener> = []
	const external: Array<Listener> = []
	const chrome = {
		runtime: {
			onMessage: { addListener: (listener: Listener) => internal.push(listener) },
			onMessageExternal: { addListener: (listener: Listener) => external.push(listener) },
		},
	}
	const timers = { setTimeout, clearTimeout, setInterval: () => 0 }
	runInNewContext(tabIdsFiles["worker.js"], { chrome, Date, Object, Array, Map, Set, Promise, ...timers })
	return {
		/** The content script of tab `tab`'s frame `frameId` handing over `token`. */
		hand: (token: string, tab: number, frameId = 0) => {
			for (const listener of internal)
				listener({ bark: "tab", token }, { tab: { id: tab }, frameId }, () => {})
		},
		resolve: (tokens: ReadonlyArray<string>) =>
			new Promise<Record<string, number>>((resolve) => {
				for (const listener of external)
					// SAFETY: the worker answers `resolve` with a record of token to tab id.
					listener({ bark: "resolve", tokens }, {}, (answer) =>
						resolve(answer as Record<string, number>),
					)
			}),
	}
}

describe("Bark's tab ids", () => {
	it("names the tab each token came from, as Chrome said which tab sent it", async () => {
		const { hand, resolve } = worker()
		const [a, b] = [newToken(), newToken()]
		hand(a, 3)
		hand(b, 4)
		expect(await resolve([a, b])).toEqual({ [a]: 3, [b]: 4 })
	})

	it("names no tab for a token two tabs sent, one only a frame sent, or one never sent", async () => {
		const { hand, resolve } = worker()
		const [shared, framed, unheard] = [newToken(), newToken(), newToken()]
		hand(shared, 3)
		hand(shared, 4)
		hand(framed, 5, 2)
		expect(await resolve([shared, framed, unheard])).toEqual({})
	})

	it("waits for a token the content script has yet to hand over", async () => {
		const { hand, resolve } = worker()
		const token = newToken()
		const answer = resolve([token])
		setTimeout(() => hand(token, 8), 20)
		expect(await answer).toEqual({ [token]: 8 })
	})

	it("hands over only what looks like a token", () => {
		expect(newToken()).toMatch(/^[0-9a-f]{32}$/)
		expect(ask("abc")).toBe('dispatchEvent(new CustomEvent("bark-tab-ask", { detail: "abc" }))')
	})
})
