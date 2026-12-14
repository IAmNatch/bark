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
	readonly runtime: { readonly lastError: undefined }
	readonly tabs: {
		readonly get: (id: number, callback: (tab: FakeTab | undefined) => void) => void
		readonly query: Answer<ReadonlyArray<FakeTab>>
	}
	readonly windows: { readonly getCurrent: Answer<object>; readonly getLastFocused: Answer<object> }
}

/** A popup's `chrome`, as Chrome gives one whose extension lacks `tabs`: tabs by id, without addresses. */
const popupWith = (known: ReadonlyArray<FakeTab>) => {
	const chrome: FakeChrome = {
		runtime: { lastError: undefined },
		tabs: {
			get: (id: number, callback: (tab: FakeTab | undefined) => void) =>
				setTimeout(() => callback(known.find((tab) => tab.id === id))),
			query: () => Promise.resolve([]),
		},
		windows: { getCurrent: () => Promise.resolve({}), getLastFocused: () => Promise.resolve({}) },
	}
	return chrome
}

describe("popupScript", () => {
	it("answers tabs.query with Bark's tabs, the one it opened over active and with its address", async () => {
		const chrome = popupWith([
			{ id: 7, status: "complete" },
			{ id: 9, url: "https://b.example/" },
		])
		runInNewContext(popupScript({ active: 7, all: [7, 9], url: "https://a.example/", title: "A" }), {
			chrome,
		})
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
		const chrome = popupWith([{ id: 3 }])
		runInNewContext(popupScript({ active: 3, all: [3, 4] }), { chrome })
		const tabs = await new Promise((resolve) => chrome.tabs.query({}, resolve))
		expect(tabs).toEqual([{ id: 3, url: undefined, title: undefined, active: true, highlighted: true }])
	})

	it("puts the popup in a current window holding the tabs when asked to populate it", async () => {
		const chrome = popupWith([{ id: 5 }])
		runInNewContext(popupScript({ active: 5, all: [5] }), { chrome })
		const window = await chrome.windows.getCurrent()
		expect(window).toMatchObject({ id: -1, focused: true, type: "normal" })
		const populated = await new Promise((resolve) =>
			chrome.windows.getLastFocused({ populate: true }, resolve),
		)
		expect(populated).toMatchObject({ tabs: [{ id: 5, active: true }] })
	})
})
