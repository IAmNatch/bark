import type { Page } from "@bark/engine"
import { Overlay, type TabId } from "@bark/protocol"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { makeFind } from "./find.ts"

// SAFETY: a tab id is a branded string, which the find module only compares and hands back.
const tab = "tab-1" as TabId
// SAFETY: as above.
const otherTab = "tab-2" as TabId

/**
 * A find module over two tabs, whose pages say which scripts they were asked to run. Each page counts its
 * own searches from 1, as the engines' do.
 */
const setup = (zoom = 1) => {
	let overlay: Overlay | null = null
	const scripts: Array<string> = []
	let active = tab
	const makePage = () => {
		let requests = 0
		// SAFETY: find only searches, stops searching, reads the zoom and runs scripts in the page.
		const page = {
			find: () => ++requests,
			stopFinding: () => {},
			zoom: () => zoom,
			run: (code: string) => Effect.sync(() => void scripts.push(code)),
		} as unknown as Page
		return { page, requests: () => requests }
	}
	const pages = new Map([
		[tab, makePage()],
		[otherTab, makePage()],
	])
	const find = makeFind({
		overlay: () => overlay,
		setOverlay: (next) => void (overlay = next),
		openOverlay: (next) => void (overlay = next),
		focusOverlay: () => {},
		activeTab: () => active,
		pageOf: (id) => pages.get(id)?.page,
		runFork: (effect) => void Effect.runSync(effect),
	})
	find.open()
	find.search("bark", true)
	return {
		find,
		scripts,
		overlay: () => overlay,
		lastRequest: () => pages.get(active)?.requests() ?? 0,
		/** Closes the bar and opens it again over another tab. */
		moveTo: (id: TabId) => {
			find.stop()
			overlay = null
			active = id
			find.open()
		},
	}
}

const match = { matches: 3, active: 1 }
const place = { top: 600, bottom: 620 }

describe("find: scrolling to the active match", () => {
	it("scrolls the page to a match the engine placed out of view", () => {
		const { find, scripts, lastRequest } = setup()
		find.found(tab, { requestId: lastRequest(), ...match, rect: place })
		expect(scripts).toHaveLength(1)
		expect(scripts[0]).toContain("scrollBy")
		expect(scripts[0]).toContain(String(place.top))
		expect(scripts[0]).toContain(String(place.bottom))
	})

	it("scrolls nothing for an engine that gave no place, as WebKit does not", () => {
		const { find, scripts, lastRequest, overlay } = setup()
		find.found(tab, { requestId: lastRequest(), ...match })
		expect(scripts).toEqual([])
		expect(overlay()).toMatchObject({ _tag: "Find", searched: true, matches: 3, active: 1 })
	})

	it("scrolls once for a match the engine tells twice, which would overshoot", () => {
		const { find, scripts, lastRequest } = setup()
		find.found(tab, { requestId: lastRequest(), ...match, rect: place })
		find.found(tab, { requestId: lastRequest(), ...match, rect: place })
		expect(scripts).toHaveLength(1)
	})

	it("scrolls again for the next match and for the same match of a later search", () => {
		const { find, scripts, lastRequest } = setup()
		find.found(tab, { requestId: lastRequest(), ...match, rect: place })
		find.search("bark", true)
		find.found(tab, { requestId: lastRequest(), matches: 3, active: 2, rect: { top: -40, bottom: -20 } })
		find.search("bark", true)
		find.found(tab, { requestId: lastRequest(), matches: 3, active: 2, rect: { top: 700, bottom: 720 } })
		expect(scripts).toHaveLength(3)
	})

	it("scrolls another tab's page to its first match, though both pages number their searches alike", () => {
		const { find, scripts, lastRequest, moveTo } = setup()
		find.found(tab, { requestId: lastRequest(), ...match, rect: place })
		moveTo(otherTab)
		find.search("bark", true)
		expect(lastRequest()).toBe(1)
		find.found(otherTab, { requestId: lastRequest(), ...match, rect: place })
		expect(scripts).toHaveLength(2)
	})

	it("measures the place in the page's own pixels, which its zoom enlarges", () => {
		const { find, scripts, lastRequest } = setup(2)
		find.found(tab, { requestId: lastRequest(), ...match, rect: place })
		expect(scripts[0]).toContain("300")
		expect(scripts[0]).toContain("310")
		expect(scripts[0]).not.toContain("600")
	})

	it("ignores an answer to an earlier search", () => {
		const { find, scripts, lastRequest, overlay } = setup()
		const stale = lastRequest()
		find.search("barker", true)
		find.found(tab, { requestId: stale, ...match, rect: place })
		expect(scripts).toEqual([])
		expect(overlay()).toMatchObject({ searched: false })
	})

	it("scrolls nothing once the bar is closed", () => {
		const { find, scripts, lastRequest } = setup()
		const request = lastRequest()
		find.stop()
		find.found(tab, { requestId: request, ...match, rect: place })
		expect(scripts).toEqual([])
	})
})
