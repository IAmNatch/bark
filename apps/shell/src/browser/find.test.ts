import type { Page } from "@bark/engine"
import { Overlay, type TabId } from "@bark/protocol"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { makeFind } from "./find.ts"

// SAFETY: a tab id is a branded string, which the find module only compares and hands back.
const tab = "tab-1" as TabId

/** A find module over one tab, whose page says which scripts it was asked to run and which searches. */
const setup = () => {
	let overlay: Overlay | null = null
	const scripts: Array<string> = []
	let requests = 0
	// SAFETY: find only searches, stops searching and runs scripts in the page.
	const page = {
		find: () => ++requests,
		stopFinding: () => {},
		run: (code: string) => Effect.sync(() => void scripts.push(code)),
	} as unknown as Page
	const find = makeFind({
		overlay: () => overlay,
		setOverlay: (next) => void (overlay = next),
		openOverlay: (next) => void (overlay = next),
		focusOverlay: () => {},
		activeTab: () => tab,
		pageOf: (id) => (id === tab ? page : undefined),
		runFork: (effect) => void Effect.runSync(effect),
	})
	find.open()
	find.search("bark", true)
	return { find, scripts, overlay: () => overlay, lastRequest: () => requests }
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
