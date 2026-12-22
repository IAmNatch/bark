import type { Page } from "@bark/engine"
import { type BrowserState, FolderId, type Tab, TabId, ProfileId } from "@bark/protocol"
import { PinnedPage, Tab as TabSchema } from "@bark/protocol"
import { sidebar } from "@bark/ui/rune/fixture"
import { Struct } from "effect"
import { describe, expect, it } from "vitest"
import { makeUiUpdates } from "./ui-updates.ts"

/** Another value of each of a tab's fields than the fixture's tabs have: a field added to `Tab` needs one here. */
const OTHER: Required<Tab> = {
	favoriteKey: "key",
	sharedFrom: "other",
	id: TabId.make("another"),
	url: "https://example.org/other",
	title: "Another title",
	zone: "Pinned",
	folder: FolderId.make("folder"),
	favicon: "bark-icon://other",
	tint: "#aa5500",
	color: "#0055aa",
	loading: true,
	canGoBack: true,
	canGoForward: true,
	audible: true,
	muted: true,
	problem: { _tag: "Crashed" },
	waking: true,
	asleep: true,
	snapshot: "bark-snapshot://other",
	certificateError: true,
	name: "Named",
	pin: { url: "https://example.org/pin", title: "Pin", favicon: null },
	away: true,
	lastShown: 5,
}

const publisher = () => {
	const sent: Array<unknown> = []
	// SAFETY: updates only `send` to a page and keep it as a key.
	const page = { send: (_: string, payload: unknown) => sent.push(payload) } as unknown as Page
	const updates = makeUiUpdates()
	return { sent, send: (state: BrowserState) => updates.send([page], state) }
}

const state = sidebar(3)
/** The state as the shell builds it for each publication: every row a new object, one tab changed by `change`. */
const rebuilt = (change: Partial<Tab> = {}): BrowserState => ({
	...state,
	tabs: state.tabs.map((tab, index) => (index === 1 ? { ...tab, ...change } : { ...tab })),
})

describe("UI updates", () => {
	it("send nothing when every tab was built again with the values it had", () => {
		const { sent, send } = publisher()
		const pin = { url: "https://example.org/", title: "Pin", favicon: null }
		send(rebuilt({ zone: "Pinned", pin }))
		send(rebuilt({ zone: "Pinned", pin: { ...pin } }))
		expect(sent).toHaveLength(1)
	})

	it.each(Struct.keys(TabSchema.fields))("send a tab whose %s changed, and no other", (field) => {
		const { sent, send } = publisher()
		send(rebuilt())
		send(rebuilt({ [field]: OTHER[field] }))
		expect(sent).toHaveLength(2)
		expect(sent[1]).toMatchObject({ _tag: "Changes", tabs: [{ [field]: OTHER[field] }] })
	})

	it.each(Struct.keys(PinnedPage.fields))("send a tab whose pin's %s changed", (field) => {
		const { sent, send } = publisher()
		const pin = { url: "https://example.org/", title: "Pinned", favicon: null }
		const other = { url: "https://example.org/pin", title: "Pin", favicon: "bark-icon://pin" }
		send(rebuilt({ zone: "Pinned", pin }))
		send(rebuilt({ zone: "Pinned", pin: { ...pin, [field]: other[field] } }))
		expect(sent[1]).toMatchObject({ _tag: "Changes", tabs: [{ pin: { [field]: other[field] } }] })
	})

	it("send a neighbouring profile's row when one of its tabs changed, and not when none did", () => {
		const { sent, send } = publisher()
		const [first] = state.profiles
		const beside = (title: string): BrowserState => ({
			...state,
			profiles: state.profiles.concat({
				...(first ?? expect.unreachable()),
				id: ProfileId.make("beside"),
				tabs: state.tabs.map((tab) => ({ ...tab, title })),
			}),
		})
		send(beside("Before"))
		send(beside("Before"))
		expect(sent).toHaveLength(1)
		send(beside("After"))
		expect(sent[1]).toMatchObject({ rows: { profiles: { put: [{ id: "beside" }] } } })
	})
})
