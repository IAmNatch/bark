/**
 * The browser's tab groups (`@bark/browser-state/groups`): Today tabs kept together under a name and a
 * colour, as an agent groups the tabs of one task. The list is held in a cell, so each change sends the UI
 * the state; a change to a group's tabs is also saved with its profile's tabs (`tab-persistence.ts`).
 */
import type { GroupColor, TabGroup, TabId } from "@bark/protocol"
import { GroupId } from "@bark/protocol"
import {
	type Groups,
	groupById,
	groupOf,
	joined,
	shownGroups,
	toggledCollapsed,
	ungrouped,
	withoutClosed,
	withoutGroup,
} from "@bark/browser-state/groups"
import { randomUUID } from "node:crypto"
import type { OpenTab, Profile } from "../browser-model.ts"
import type { Cell } from "./cell.ts"

export interface GroupsOptions {
	readonly cell: <A>(initial: A) => Cell<A>
	readonly tabs: ReadonlyMap<TabId, OpenTab>
	/** The profile on screen. */
	readonly profile: () => Profile
	/** Lays out the tabs of the profile on screen again: a split one left is a tab of its own. */
	readonly showTabs: () => void
	/** The profile's tabs changed, to be saved. */
	readonly changed: (owner: Profile) => void
	readonly close: (tab: TabId, reopenable: boolean) => void
}

export const makeGroups = ({ cell, tabs, profile, showTabs, changed, close }: GroupsOptions) => {
	const groups = cell<Groups>([])
	const ownerOf = (tab: TabId | undefined) => (tab === undefined ? undefined : tabs.get(tab)?.profile)

	/**
	 * Puts tabs in the group, out of any other, and moves them together in Today: after the group's last
	 * tab, or to the top of Today for a new group. Tabs of another profile than the group's stay out.
	 */
	const addToGroup = (id: GroupId, add: ReadonlyArray<TabId>) => {
		const group = groupById(groups.get(), id)
		if (group === undefined) return
		const owner = ownerOf(group.tabs[0] ?? add[0])
		if (owner === undefined) return
		const joining = add.filter((tab) => tabs.get(tab)?.profile === owner && !group.tabs.includes(tab))
		// A group's tabs are Today rows of their own: a tab joining one leaves its split.
		owner.dispatch({ _tag: "Group", joining, members: group.tabs })
		groups.update((all) => joined(all, id, joining))
		if (owner === profile()) showTabs()
	}

	const createGroup = (name: string, color: GroupColor, add: ReadonlyArray<TabId>): GroupId => {
		const id = GroupId.make(randomUUID())
		groups.update((all) => [...all, { id, name, color, collapsed: false, tabs: [] }])
		addToGroup(id, add)
		return id
	}

	const ungroup = (remove: ReadonlyArray<TabId>) => {
		for (const id of remove) {
			const owner = ownerOf(id)
			if (owner) changed(owner)
		}
		groups.update((all) => ungrouped(all, remove))
	}

	const toggleCollapsed = (id: GroupId) => {
		const owner = ownerOf(groupById(groups.get(), id)?.tabs[0])
		if (owner) changed(owner)
		groups.update((all) => toggledCollapsed(all, id))
	}

	/** Closes the group and its tabs; `reopenable` says whether ⇧⌘T brings them back. */
	const closeGroup = (id: GroupId, reopenable: boolean) => {
		const group = groupById(groups.get(), id)
		groups.update((all) => withoutGroup(all, id))
		for (const tab of group?.tabs ?? []) close(tab, reopenable)
	}

	return {
		/** Every group, as kept. */
		all: groups.get,
		/** Replaces them all, as tabs are restored at launch. */
		set: (next: Groups) => groups.set(next),
		groupOf: (tab: TabId): TabGroup | undefined => groupOf(groups.get(), tab),
		/** The groups as the sidebar shows them: with the tabs still open, in its order, none empty. */
		shown: () => shownGroups(groups.get(), (tab) => tabs.get(tab)?.profile.order),
		addToGroup,
		createGroup,
		ungroup,
		toggleCollapsed,
		closeGroup,
		/** A tab closed: it leaves its group, and a group left empty goes. */
		forget: (tab: TabId) => groups.update((all) => withoutClosed(all, tab)),
	}
}
