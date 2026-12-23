import {
	BrowserState,
	BrowserUpdate,
	type BrowserSnapshot,
	diffRows,
	Download,
	Extension,
	KEYED_FIELDS,
	KEYED_ROWS,
	LiveFolder,
	ModView,
	PinnedFolder,
	PinnedPage,
	Profile,
	Split,
	Tab,
	TabGroup,
	Theme,
} from "@bark/protocol"
import { Channel } from "@bark/protocol/channels"
import type { Page } from "@bark/engine"
import { Equal, Schema, Struct } from "effect"

const fields = Struct.keys(Struct.omit(BrowserState.fields, ["tabs", ...KEYED_FIELDS]))
const wholeTab = Schema.toEquivalence(Tab)
const wholeProfile = Schema.toEquivalence(Profile)
const profileKeys = Struct.keys(Struct.omit(Profile.fields, ["tabs"]))

const samePin = (a: PinnedPage | null, b: PinnedPage | null) =>
	a === b || (a !== null && b !== null && a.url === b.url && a.title === b.title && a.favicon === b.favicon)

/**
 * Whether two tabs hold the very same values. Every publication builds every tab again, nearly all as they
 * were, so each field is read by name, many times faster than through the schema. A field missing here would
 * go unsent: the test changes each of the schema's in turn.
 */
const holdsSame = (a: Tab, b: Tab) =>
	a.id === b.id &&
	a.url === b.url &&
	a.title === b.title &&
	a.zone === b.zone &&
	a.folder === b.folder &&
	a.favicon === b.favicon &&
	a.tint === b.tint &&
	a.color === b.color &&
	a.loading === b.loading &&
	a.canGoBack === b.canGoBack &&
	a.canGoForward === b.canGoForward &&
	a.audible === b.audible &&
	a.muted === b.muted &&
	a.problem === b.problem &&
	a.waking === b.waking &&
	a.asleep === b.asleep &&
	a.snapshot === b.snapshot &&
	a.certificateError === b.certificateError &&
	a.name === b.name &&
	a.away === b.away &&
	a.lastShown === b.lastShown &&
	a.favoriteKey === b.favoriteKey &&
	a.sharedFrom === b.sharedFrom &&
	samePin(a.pin, b.pin)

/** The schema has the last word on tabs that hold other values, or the same ones in other objects. */
const sameTab = (a: Tab, b: Tab): boolean => a === b || holdsSame(a, b) || wholeTab(a, b)

const sameProfile = (a: Profile, b: Profile): boolean =>
	a === b ||
	(profileKeys.every((key) => a[key] === b[key]) &&
		a.tabs.length === b.tabs.length &&
		a.tabs.every((tab, index) => {
			const other = b.tabs[index]
			return other !== undefined && sameTab(tab, other)
		})) ||
	wholeProfile(a, b)

/** Each keyed list's rows compared alike, as `Equal` compares a field. */
const sameRow = {
	profiles: sameProfile,
	mods: Schema.toEquivalence(ModView),
	extensions: Schema.toEquivalence(Extension),
	themes: Schema.toEquivalence(Theme),
	downloads: Schema.toEquivalence(Download),
	groups: Schema.toEquivalence(TabGroup),
	liveFolders: Schema.toEquivalence(LiveFolder),
	folders: Schema.toEquivalence(PinnedFolder),
	splits: Schema.toEquivalence(Split),
}

/**
 * The keyed lists (`KEYED_ROWS`) that changed, a row at a time, and those that cannot be said so (a key
 * repeated), which go whole with the other fields.
 */
const keyedChanges = (before: BrowserState, next: BrowserState) => {
	const rows: { -readonly [K in keyof NonNullable<Changes["rows"]>]: NonNullable<Changes["rows"]>[K] } = {}
	const whole: { -readonly [K in keyof Changes["fields"]]: Changes["fields"][K] } = {}
	const diff = <A>(
		from: ReadonlyArray<A>,
		to: ReadonlyArray<A>,
		key: (row: A) => string,
		same: (a: A, b: A) => boolean,
	) => (from === to ? undefined : diffRows(from, to, key, same))
	const each = {
		profiles: diff(before.profiles, next.profiles, KEYED_ROWS.profiles, sameRow.profiles),
		mods: diff(before.mods, next.mods, KEYED_ROWS.mods, sameRow.mods),
		extensions: diff(before.extensions, next.extensions, KEYED_ROWS.extensions, sameRow.extensions),
		themes: diff(before.themes, next.themes, KEYED_ROWS.themes, sameRow.themes),
		downloads: diff(before.downloads, next.downloads, KEYED_ROWS.downloads, sameRow.downloads),
		groups: diff(before.groups, next.groups, KEYED_ROWS.groups, sameRow.groups),
		liveFolders: diff(before.liveFolders, next.liveFolders, KEYED_ROWS.liveFolders, sameRow.liveFolders),
		folders: diff(before.folders, next.folders, KEYED_ROWS.folders, sameRow.folders),
		splits: diff(before.splits, next.splits, KEYED_ROWS.splits, sameRow.splits),
	}
	if (each.profiles === "whole") whole.profiles = next.profiles
	else if (each.profiles) rows.profiles = each.profiles
	if (each.mods === "whole") whole.mods = next.mods
	else if (each.mods) rows.mods = each.mods
	if (each.extensions === "whole") whole.extensions = next.extensions
	else if (each.extensions) rows.extensions = each.extensions
	if (each.themes === "whole") whole.themes = next.themes
	else if (each.themes) rows.themes = each.themes
	if (each.downloads === "whole") whole.downloads = next.downloads
	else if (each.downloads) rows.downloads = each.downloads
	if (each.groups === "whole") whole.groups = next.groups
	else if (each.groups) rows.groups = each.groups
	if (each.liveFolders === "whole") whole.liveFolders = next.liveFolders
	else if (each.liveFolders) rows.liveFolders = each.liveFolders
	if (each.folders === "whole") whole.folders = next.folders
	else if (each.folders) rows.folders = each.folders
	if (each.splits === "whole") whole.splits = next.splits
	else if (each.splits) rows.splits = each.splits
	return { rows, whole }
}
type Changes = Extract<BrowserUpdate, { _tag: "Changes" }>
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
	const keyed = keyedChanges(before, next)
	const anyRows = Object.keys(keyed.rows).length > 0
	if (!changed.length && !reordered && !tabs.length && !anyRows && !Object.keys(keyed.whole).length)
		return undefined
	const update: Changes = {
		_tag: "Changes",
		revision: previous.revision + 1,
		fields: { ...Struct.pick(next, changed), ...keyed.whole },
		tabs,
		...(anyRows ? { rows: keyed.rows } : undefined),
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
