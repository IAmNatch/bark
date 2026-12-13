import { BrowserState, BrowserUpdate, type BrowserSnapshot, Tab } from "@bark/protocol"
import { Channel } from "@bark/protocol/channels"
import type { Page } from "@bark/engine"
import { Equal, Schema, Struct } from "effect"

const fields = Struct.keys(Struct.omit(BrowserState.fields, ["tabs"]))
const sameTab = Schema.toEquivalence(Tab)
const encode = Schema.encodeSync(BrowserUpdate)

/** Compare once per distinct projection in a frame. Unchanged rows never cross IPC. */
const changes = (previous: BrowserSnapshot, next: BrowserState): BrowserUpdate | undefined => {
	const before = previous.state
	const changed = fields.filter((key) => !Equal.equals(before[key], next[key]))
	// JSON transports drop undefined fields. Replace the projection when a field disappears,
	// for example when a private profile must clear the public profile's sync status.
	if (changed.some((key) => next[key] === undefined))
		return { _tag: "Snapshot", revision: previous.revision + 1, state: next }
	const reordered =
		before.tabs.length !== next.tabs.length || next.tabs.some((row, i) => row.id !== before.tabs[i]?.id)
	const byId = reordered ? new Map(before.tabs.map((row) => [row.id, row])) : undefined
	const tabs = next.tabs.filter((row, i) => {
		const old = byId ? byId.get(row.id) : before.tabs[i]
		return !old || !sameTab(old, row)
	})
	if (!changed.length && !reordered && !tabs.length) return undefined
	const update: BrowserUpdate = {
		_tag: "Changes",
		revision: previous.revision + 1,
		fields: Struct.pick(next, changed),
		tabs,
	}
	return reordered ? { ...update, order: next.tabs.map((row) => row.id) } : update
}

/** A view can reload independently. Never reuse another profile's baseline for an auxiliary window. */
export const makeUiUpdates = () => {
	const delivered = new WeakMap<Page, BrowserSnapshot>()
	return {
		reset: (page: Page) => {
			delivered.delete(page)
		},
		send: (pages: readonly Page[], state: BrowserState) => {
			const groups = new Map<BrowserSnapshot | undefined, Page[]>()
			for (const page of pages) {
				const previous = delivered.get(page)
				const group = groups.get(previous)
				if (group) group.push(page)
				else groups.set(previous, [page])
			}
			for (const [previous, group] of groups) {
				const update: BrowserUpdate | undefined = previous
					? changes(previous, state)
					: { _tag: "Snapshot", revision: 1, state }
				if (!update) continue
				const encoded = encode(update)
				const current = { revision: update.revision, state }
				for (const page of group) {
					page.send(Channel.state, encoded)
					delivered.set(page, current)
				}
			}
		},
	}
}
