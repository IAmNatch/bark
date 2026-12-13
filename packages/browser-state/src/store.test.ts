import { describe, it, expect } from "vitest"
import { FolderId, SplitId, TabId } from "@bark/protocol"
import { makeBrowserStore, type ChangeSet, shownIdsOf } from "./store.ts"
import { folderNode, tabNode, tabsOf } from "./pinned.ts"

const first = TabId.make("a")
const second = TabId.make("b")
const third = TabId.make("c")
const splitId = SplitId.make("split")
const seeded = () => {
	const changes: ChangeSet[] = []
	const store = makeBrowserStore((change) => changes.push(change))
	for (const id of [first, second, third])
		store.dispatch({ _tag: "Insert", id, zone: "Today", index: Infinity })
	store.dispatch({ _tag: "Select", id: first })
	return { store, changes }
}
describe("Profile browser state", () => {
	it("ignores stale selections and split sizes without changing the revision", () => {
		const { store, changes } = seeded()
		const initial = store.state
		expect(store.dispatch({ _tag: "Select", id: TabId.make("unknown") })).toBe(false)
		expect(store.dispatch({ _tag: "Resize", id: splitId, sizes: [1] })).toBe(false)
		expect(store.state).toBe(initial)
		store.dispatch({ _tag: "Select", id: third })
		expect(initial.activeTabId).toBe(first)
		expect(changes.at(-1)).toEqual({ revision: 5, selection: true, tabs: true, closed: false })
	})
	it("moves a whole split into a folder, then focuses the adjacent pane on close", () => {
		const { store, changes } = seeded()
		store.dispatch({ _tag: "Split", id: third, side: "Right", splitId })
		const before = store.state
		expect(shownIdsOf(before)).toEqual([first, third])
		store.dispatch({
			_tag: "SetPinned",
			tree: [folderNode(FolderId.make("docs"), "Docs", [tabNode(first)])],
			pin: [first],
		})
		expect(tabsOf(store.state.pinnedTree)).toEqual([first, third])
		expect(before.pinnedTree).toEqual([])
		store.dispatch({
			_tag: "Close",
			id: first,
			keep: false,
			closed: { index: 0, url: "https://first.example", zone: "Pinned", history: null },
		})
		expect(store.state.activeTabId).toBe(third)
		expect(store.state.splits).toEqual([])
		expect(changes.at(-1)).toMatchObject({ tabs: true, closed: true, selection: true })
		store.dispatch({ _tag: "Insert", id: first, zone: "Pinned", index: Infinity })
		store.dispatch({ _tag: "Reopen", id: first })
		expect(store.state.closed).toEqual([])
		expect(store.state.order.map((row) => row.id)).toEqual([first, third, second])
	})
	it("preserves a pin moved into a Today split", () => {
		const { store, changes } = seeded()
		store.dispatch({ _tag: "Move", id: third, zone: "Pinned", index: 0 })
		const before = store.state
		store.dispatch({ _tag: "Split", id: third, side: "Right", splitId })
		expect(changes.at(-1)?.pinsBefore).toBe(before)
		expect(tabsOf(store.state.pinnedTree)).toEqual([])
	})
	it("preserves the pinned row when closing only its page", () => {
		const { store } = seeded()
		store.dispatch({ _tag: "Move", id: first, zone: "Pinned", index: 0 })
		store.dispatch({ _tag: "Close", id: first, keep: true })
		expect(tabsOf(store.state.pinnedTree)).toEqual([first])
		expect(store.state.activeTabId).toBe(second)
		expect(store.state.closed).toHaveLength(0)
	})
})
