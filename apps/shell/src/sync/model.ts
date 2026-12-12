import {
	DEFAULT_THEME_ID,
	type FolderId,
	PRESET_THEMES,
	type ProfileId,
	type TabId,
	type Theme,
	type ThemeId,
} from "@bark/protocol"
import { randomUUID } from "node:crypto"
import { type OpenTab, type Profile, urlOf } from "../browser-model.ts"
import type { LayoutPrefs } from "../layout-prefs.ts"
import { folderNode, type PinnedNode, type PinnedTree, tabNode } from "../pinned.ts"
import type { ProfileMeta } from "../profiles.ts"
import { type Mutation, type Item, portableUrl, validate } from "./items.ts"

export interface Model {
	readonly profiles: ReadonlyArray<Profile>
	readonly tabs: ReadonlyMap<TabId, OpenTab>
	readonly themes: ReadonlyArray<Theme>
	readonly prefs: LayoutPrefs
}

export const snapshot = ({ profiles, tabs, themes, prefs }: Model) => {
	const items: Array<Item> = [
		{ _tag: "AddressBar", place: prefs.addressBar },
		{ _tag: "ConfirmQuit", confirm: prefs.confirmQuit },
	]
	for (const theme of themes) items.push({ _tag: "Theme", theme })
	for (const owner of profiles) {
		if (owner.private) continue
		const { id: profile, name, icon, themeId } = owner
		items.push({ _tag: "Profile", id: profile, name, icon }, { _tag: "Appearance", id: profile, themeId })
		const walk = (tree: PinnedTree, parent: FolderId | null) => {
			let at = 0
			for (const node of tree) {
				if (node._tag === "Folder") {
					items.push(
						{ _tag: "Folder", profile, id: node.id, name: node.name, collapsed: node.collapsed },
						{ _tag: "Position", profile, id: node.id, parent, at: at++ },
					)
					walk(node.children, node.id)
				} else {
					const tab = tabs.get(node.id)
					if (!tab || tab.profile !== owner) throw new Error("Unsettled sidebar")
					const url = urlOf(tab)
					if (!portableUrl(url)) {
						delete tab.syncId
						continue
					}
					const id = (tab.syncId ??= randomUUID())
					items.push(
						{ _tag: "Pin", profile, id, url, name: tab.name },
						{ _tag: "Position", profile, id, parent, at: at++ },
					)
				}
			}
		}
		walk(owner.pinnedTree, null)
	}
	return validate(items)
}

type Node = Extract<Item, { _tag: "Folder" | "Pin" }>
type Position = Extract<Item, { _tag: "Position" }>
interface Sidebar {
	readonly nodes: Map<string, Node>
	readonly positions: Map<string, Position>
}

/** Concurrent moves can form a cycle or orphan a child. Promote such nodes to the root, deterministically. */
const childrenOf = ({ nodes, positions }: Sidebar) => {
	const groups = new Map<string | null, Array<Node>>()
	const parentOf = (id: string) => positions.get(id)?.parent ?? null
	for (const node of nodes.values()) {
		let parent = parentOf(node.id)
		const seen = new Set([node.id])
		for (let next = parent; next !== null; next = parentOf(next)) {
			if (seen.has(next) || nodes.get(next)?._tag !== "Folder" || seen.size > 100) {
				parent = null
				break
			}
			seen.add(next)
		}
		const group = groups.get(parent) ?? []
		group.push(node)
		groups.set(parent, group)
	}
	const rank = (node: Node) => positions.get(node.id)?.at ?? Infinity
	for (const group of groups.values()) group.sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1))
	return groups
}

interface SyncedPrefs {
	addressBar?: LayoutPrefs["addressBar"]
	confirmQuit?: boolean
}

export const materialize = (changes: ReadonlyArray<Mutation>) => {
	const metas: Array<ProfileMeta> = []
	const themes: Array<Theme> = []
	const appearance = new Map<ProfileId, ThemeId>()
	const sidebars = new Map<ProfileId, Sidebar>()
	const prefs: SyncedPrefs = {}
	const folderIds = new Set<string>()
	for (const { value } of changes) {
		if (value === null) continue
		if (value._tag === "Theme") themes.push(value.theme)
		if (value._tag === "AddressBar") prefs.addressBar = value.place
		if (value._tag === "ConfirmQuit") prefs.confirmQuit = value.confirm
		if (value._tag === "Appearance") appearance.set(value.id, value.themeId)
		if ("profile" in value) {
			const sidebar = sidebars.get(value.profile) ?? {
				nodes: new Map<string, Node>(),
				positions: new Map<string, Position>(),
			}
			sidebars.set(value.profile, sidebar)
			if (value._tag === "Position") sidebar.positions.set(value.id, value)
			else {
				if (sidebar.nodes.has(value.id)) throw new Error("Duplicate node")
				if (value._tag === "Folder") {
					if (folderIds.has(value.id)) throw new Error("Duplicate folder")
					folderIds.add(value.id)
				}
				sidebar.nodes.set(value.id, value)
			}
		}
	}
	const available = new Set([...PRESET_THEMES, ...themes].map((theme) => theme.id))
	for (const { value } of changes) {
		if (value?._tag !== "Profile") continue
		const { id, name, icon } = value
		const themeId = appearance.get(id) ?? DEFAULT_THEME_ID
		metas.push({ id, name, icon, themeId: available.has(themeId) ? themeId : DEFAULT_THEME_ID })
	}
	return { metas, themes, sidebars, prefs }
}

/**
 * Reuse local tabs (including their histories, renderers and splits). When a pin disappears or its
 * destination changes, keep the old page in Today. Never navigate an existing page on another device's behalf.
 */
export const applySidebar = (
	owner: Profile,
	tabs: Model["tabs"],
	sidebar: Sidebar | undefined,
	add: (url: string) => OpenTab,
) => {
	const groups = sidebar ? childrenOf(sidebar) : new Map<string | null, Array<Node>>()
	const existing = new Map<string, OpenTab>()
	const local = new Map<string | null, Array<{ at: number; node: PinnedNode }>>()
	const collect = (tree: PinnedTree, parent: string | null) => {
		tree.forEach((node, at) => {
			if (node._tag === "Folder") return collect(node.children, node.id)
			const tab = tabs.get(node.id)
			if (!tab) return
			if (tab.syncId && portableUrl(urlOf(tab))) existing.set(tab.syncId, tab)
			else {
				const target = parent && sidebar?.nodes.get(parent)?._tag === "Folder" ? parent : null
				const list = local.get(target) ?? []
				list.push({ at, node })
				local.set(target, list)
			}
		})
	}
	collect(owner.pinnedTree, null)
	const build = (parent: string | null): Array<PinnedNode> => {
		const tree = (groups.get(parent) ?? []).map((node): PinnedNode => {
			if (node._tag === "Folder") return folderNode(node.id, node.name, build(node.id), node.collapsed)
			const old = existing.get(node.id)
			const tab = old && urlOf(old) === node.url ? old : add(node.url)
			if (tab === old) existing.delete(node.id)
			tab.syncId = node.id
			tab.name = node.name
			return tabNode(tab.id)
		})
		for (const { at, node } of local.get(parent) ?? []) tree.splice(at, 0, node)
		return tree
	}
	owner.pinnedTree = build(null)
	const removed = new Set<TabId>()
	for (const tab of existing.values()) {
		delete tab.syncId
		removed.add(tab.id)
	}
	owner.order = owner.order.map((placed) =>
		removed.has(placed.id) ? { ...placed, zone: "Today" } : placed,
	)
}
