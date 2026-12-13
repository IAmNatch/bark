import { Schema, Struct } from "effect"
import { BrowserState } from "./state.ts"
import { Tab } from "./tab.ts"
import { TabId } from "./tab-id.ts"

const Fields = Schema.Struct(Struct.map(Struct.omit(BrowserState.fields, ["tabs"]), Schema.optionalKey))

/** Revisions belong to a single UI document. A missing order preserves the current membership. */
export const BrowserUpdate = Schema.TaggedUnion({
	Snapshot: { revision: Schema.Int, state: BrowserState },
	Changes: {
		revision: Schema.Int,
		fields: Fields,
		tabs: Schema.Array(Tab),
		order: Schema.optionalKey(Schema.Array(TabId)),
	},
})
export type BrowserUpdate = typeof BrowserUpdate.Type
export interface BrowserSnapshot {
	readonly revision: number
	readonly state: BrowserState
}

/** A missing base or inconsistent set of ids needs a new snapshot from the shell. */
export function applyBrowserUpdate(
	previous: BrowserSnapshot | undefined,
	update: BrowserUpdate,
): BrowserSnapshot | undefined {
	if (update._tag === "Snapshot") return update
	if (!previous || previous.revision + 1 !== update.revision) return undefined
	let tabs = previous.state.tabs
	if (update.order !== undefined || update.tabs.length > 0) {
		const replacements = new Map(update.tabs.map((tab) => [tab.id, tab]))
		if (replacements.size !== update.tabs.length) return undefined
		if (update.order === undefined) {
			tabs = tabs.map((tab) => {
				const next = replacements.get(tab.id)
				if (!next) return tab
				replacements.delete(tab.id)
				return next
			})
			if (replacements.size) return undefined
		} else {
			const known = new Map(tabs.map((tab) => [tab.id, tab]))
			for (const row of update.tabs) known.set(row.id, row)
			const ordered: Tab[] = []
			for (const id of update.order) {
				const row = known.get(id)
				if (!row) return undefined
				known.delete(id)
				replacements.delete(id)
				ordered.push(row)
			}
			if (replacements.size) return undefined
			tabs = ordered
		}
	}
	return { revision: update.revision, state: { ...previous.state, ...update.fields, tabs } }
}
