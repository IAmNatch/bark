import { Schema, Struct } from "effect"
import { Download } from "./downloads.ts"
import { PinnedFolder } from "./folders.ts"
import { LiveFolder } from "./live-folders.ts"
import { ModView } from "./mod.ts"
import { BrowserState } from "./state.ts"
import { Extension, Profile, Split, Tab, TabGroup } from "./tab.ts"
import { TabId } from "./tab-id.ts"
import { Theme } from "./theme.ts"

/**
 * The lists of the state, besides `tabs`, that change a row at a time and are sent so: each row by its key,
 * and their order only when it changed. Any other field goes whole.
 */
export const KEYED_ROWS = {
	profiles: (row: Profile) => row.id,
	mods: (row: ModView) => row.manifest.id,
	extensions: (row: Extension) => row.id,
	themes: (row: Theme) => row.id,
	downloads: (row: Download) => row.id,
	groups: (row: TabGroup) => row.id,
	liveFolders: (row: LiveFolder) => row.id,
	folders: (row: PinnedFolder) => row.id,
	splits: (row: Split) => row.id,
} as const
export type KeyedField = keyof typeof KEYED_ROWS
export const KEYED_FIELDS = Struct.keys(KEYED_ROWS)

/** A list's rows that changed or are new, and, when rows came, went or moved, every key in its order. */
const RowChanges = <S extends Schema.Top>(row: S) =>
	Schema.Struct({ put: Schema.Array(row), order: Schema.optionalKey(Schema.Array(Schema.String)) })
export interface RowChanges<A> {
	readonly put: ReadonlyArray<A>
	readonly order?: ReadonlyArray<string>
}

const Fields = Schema.Struct(Struct.map(Struct.omit(BrowserState.fields, ["tabs"]), Schema.optionalKey))
const Rows = Schema.Struct({
	profiles: Schema.optionalKey(RowChanges(Profile)),
	mods: Schema.optionalKey(RowChanges(ModView)),
	extensions: Schema.optionalKey(RowChanges(Extension)),
	themes: Schema.optionalKey(RowChanges(Theme)),
	downloads: Schema.optionalKey(RowChanges(Download)),
	groups: Schema.optionalKey(RowChanges(TabGroup)),
	liveFolders: Schema.optionalKey(RowChanges(LiveFolder)),
	folders: Schema.optionalKey(RowChanges(PinnedFolder)),
	splits: Schema.optionalKey(RowChanges(Split)),
} satisfies Record<KeyedField, Schema.Top>)

/** Revisions belong to a single UI document. A missing order preserves the current membership. */
export const BrowserUpdate = Schema.TaggedUnion({
	Snapshot: { revision: Schema.Int, state: BrowserState },
	Changes: {
		revision: Schema.Int,
		fields: Fields,
		tabs: Schema.Array(Tab),
		order: Schema.optionalKey(Schema.Array(TabId)),
		/** The keyed lists (`KEYED_ROWS`) that changed, a row at a time. */
		rows: Schema.optionalKey(Rows),
	},
})
export type BrowserUpdate = typeof BrowserUpdate.Type
export interface BrowserSnapshot {
	readonly revision: number
	readonly state: BrowserState
}

/**
 * `list` with `changes` applied: each row put in place of the one with its key, and with an order, the rows in
 * it. `undefined` when they do not fit the list (a key put twice, a row put that is in neither the list nor
 * the order, a key in the order that no row has), for which the shell sends a snapshot.
 */
export function applyRows<A>(
	list: ReadonlyArray<A>,
	changes: RowChanges<A>,
	key: (row: A) => string,
): ReadonlyArray<A> | undefined {
	const replacements = new Map(changes.put.map((row) => [key(row), row]))
	if (replacements.size !== changes.put.length) return undefined
	if (changes.order === undefined) {
		const next = list.map((row) => {
			const replacement = replacements.get(key(row))
			if (!replacement) return row
			replacements.delete(key(row))
			return replacement
		})
		return replacements.size ? undefined : next
	}
	const known = new Map(list.map((row) => [key(row), row]))
	for (const row of changes.put) known.set(key(row), row)
	const ordered: A[] = []
	for (const id of changes.order) {
		const row = known.get(id)
		if (!row) return undefined
		known.delete(id)
		replacements.delete(id)
		ordered.push(row)
	}
	return replacements.size ? undefined : ordered
}

/**
 * What changed from `before` to `next`, a row at a time: `undefined` when nothing did, and `"whole"` when
 * a list repeats a key, which rows by key cannot say.
 */
export function diffRows<A>(
	before: ReadonlyArray<A>,
	next: ReadonlyArray<A>,
	key: (row: A) => string,
	same: (a: A, b: A) => boolean,
): RowChanges<A> | "whole" | undefined {
	const keys = next.map(key)
	if (new Set(keys).size !== keys.length || new Set(before.map(key)).size !== before.length) return "whole"
	const reordered =
		before.length !== next.length ||
		keys.some((id, i) => before[i] === undefined || id !== key(before[i]))
	const byKey = reordered ? new Map(before.map((row) => [key(row), row])) : undefined
	const put = next.filter((row, i) => {
		const old = byKey ? byKey.get(keys[i] ?? "") : before[i]
		return !old || !same(old, row)
	})
	if (!reordered && !put.length) return undefined
	return reordered ? { put, order: keys } : { put }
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
		const next = applyRows<Tab>(
			tabs,
			update.order === undefined ? { put: update.tabs } : { put: update.tabs, order: update.order },
			(tab) => tab.id,
		)
		if (!next) return undefined
		tabs = next
	}
	const state = { ...previous.state, ...update.fields, tabs }
	const rows = update.rows
	if (rows === undefined) return { revision: update.revision, state }
	/** `list` with its rows put back, or `undefined` once any list's do not fit. */
	let fits = true
	const put = <A>(list: ReadonlyArray<A>, changes: RowChanges<A> | undefined, key: (row: A) => string) => {
		if (changes === undefined || !fits) return list
		const next = applyRows(list, changes, key)
		if (next === undefined) fits = false
		return next ?? list
	}
	const next: BrowserState = {
		...state,
		profiles: put(state.profiles, rows.profiles, KEYED_ROWS.profiles),
		mods: put(state.mods, rows.mods, KEYED_ROWS.mods),
		extensions: put(state.extensions, rows.extensions, KEYED_ROWS.extensions),
		themes: put(state.themes, rows.themes, KEYED_ROWS.themes),
		downloads: put(state.downloads, rows.downloads, KEYED_ROWS.downloads),
		groups: put(state.groups, rows.groups, KEYED_ROWS.groups),
		liveFolders: put(state.liveFolders, rows.liveFolders, KEYED_ROWS.liveFolders),
		folders: put(state.folders, rows.folders, KEYED_ROWS.folders),
		splits: put(state.splits, rows.splits, KEYED_ROWS.splits),
	}
	return fits ? { revision: update.revision, state: next } : undefined
}
