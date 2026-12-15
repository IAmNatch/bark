import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { popupScript } from "./popup-script.ts"

interface FakeTab {
	readonly id: number
	readonly url?: string
	readonly status?: string
}

/** What the tests ask `tabs.query` and `windows.getCurrent`. */
interface Asked {
	readonly active?: boolean
	readonly currentWindow?: boolean
	readonly url?: string
	readonly populate?: boolean
}
type Answer<A> = (options?: Asked, callback?: (value: A) => void) => Promise<A>

/** The part of a popup's `chrome` the script replaces. */
interface FakeChrome {
	readonly runtime: {
		readonly lastError: undefined
		readonly sendMessage: (
			extension: string,
			message: { tokens: ReadonlyArray<string> },
			callback: (answer: Record<string, number>) => void,
		) => void
	}
	readonly tabs: {
		readonly get: (id: number, callback: (tab: FakeTab | undefined) => void) => void
		readonly query: Answer<ReadonlyArray<FakeTab>>
	}
	readonly windows: { readonly getCurrent: Answer<object>; readonly getLastFocused: Answer<object> }
}

const RESOLVER = "barkbarkbarkbarkbarkbarkbarkbark"

/**
 * A popup's `chrome`, as Chrome gives one whose extension lacks `tabs`: tabs by id, without addresses; and
 * Bark's own extension, which knows the tab each token in `heard` came from.
 */
const popupWith = (known: ReadonlyArray<FakeTab>, heard: Record<string, number> = {}) => {
	const asked: Array<string> = []
	const chrome: FakeChrome = {
		runtime: {
			lastError: undefined,
			sendMessage: (extension, message, callback) => {
				asked.push(extension)
				setTimeout(() =>
					callback(
						Object.fromEntries(
							message.tokens.flatMap((token) => {
								const id = heard[token]
								return id === undefined ? [] : [[token, id] as const]
							}),
						),
					),
				)
			},
		},
		tabs: {
			get: (id: number, callback: (tab: FakeTab | undefined) => void) =>
				setTimeout(() => callback(known.find((tab) => tab.id === id))),
			query: () => Promise.resolve([]),
		},
		windows: { getCurrent: () => Promise.resolve({}), getLastFocused: () => Promise.resolve({}) },
	}
	return Object.assign(chrome, { asked })
}

const A = "a".repeat(32)
const B = "b".repeat(32)
const C = "c".repeat(32)

describe("popupScript", () => {
	it("answers tabs.query with Bark's tabs, the one it opened over active and with its address", async () => {
		const chrome = popupWith(
			[
				{ id: 7, status: "complete" },
				{ id: 9, url: "https://b.example/" },
			],
			{ [A]: 7, [B]: 9 },
		)
		runInNewContext(
			popupScript({
				resolver: RESOLVER,
				active: A,
				all: [A, B],
				url: "https://a.example/",
				title: "A",
			}),
			{ chrome },
		)
		const active = await chrome.tabs.query({ active: true, currentWindow: true })
		expect(active).toEqual([
			{
				id: 7,
				status: "complete",
				url: "https://a.example/",
				title: "A",
				active: true,
				highlighted: true,
			},
		])
		const all = await chrome.tabs.query({})
		expect(all.map((tab) => tab.id)).toEqual([7, 9])
		expect(await chrome.tabs.query({ url: "https://b.example/*" })).toEqual([
			{ id: 9, url: "https://b.example/", active: false, highlighted: false },
		])
		expect(await chrome.tabs.query({ active: false })).toEqual([
			{ id: 9, url: "https://b.example/", active: false, highlighted: false },
		])
	})

	it("answers by callback too, and leaves out a tab that closed", async () => {
		const chrome = popupWith([{ id: 3 }], { [A]: 3, [B]: 4 })
		runInNewContext(popupScript({ resolver: RESOLVER, active: A, all: [A, B] }), { chrome })
		const tabs = await new Promise((resolve) => chrome.tabs.query({}, resolve))
		expect(tabs).toEqual([{ id: 3, url: undefined, title: undefined, active: true, highlighted: true }])
	})

	it("puts the popup in a current window holding the tabs when asked to populate it", async () => {
		const chrome = popupWith([{ id: 5 }], { [A]: 5 })
		runInNewContext(popupScript({ resolver: RESOLVER, active: A, all: [A] }), { chrome })
		const window = await chrome.windows.getCurrent()
		expect(window).toMatchObject({ id: -1, focused: true, type: "normal" })
		const populated = await new Promise((resolve) =>
			chrome.windows.getLastFocused({ populate: true }, resolve),
		)
		expect(populated).toMatchObject({ tabs: [{ id: 5, active: true }] })
	})

	it("has a tab only as Bark's own extension heard its token, once, from the one tab it came from", async () => {
		const chrome = popupWith([{ id: 3 }, { id: 4 }], { [A]: 3 })
		runInNewContext(popupScript({ resolver: RESOLVER, active: B, all: [A, B, C] }), { chrome })
		// The active page's token was never heard: no tab is active, and nothing is made up for it.
		expect(await chrome.tabs.query({ active: true })).toEqual([])
		expect((await chrome.tabs.query({})).map((tab) => tab.id)).toEqual([3])
		expect(chrome.asked).toEqual([RESOLVER])
	})
})
