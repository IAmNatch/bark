/**
 * Tab groups, as pure changes to the list of them: each group with its tabs, a tab in one group at most.
 * A group's tabs are all one profile's Today tabs, and the group follows its first tab's profile; a group
 * just made has no tabs and is no profile's yet, which is why the list is the browser's, not a profile's
 * `SidebarState`. Moving a joining tab into place in its profile's sidebar is the store's `Group` action.
 */
import type { GroupId, TabGroup, TabId } from "@bark/protocol"

export type Groups = ReadonlyArray<TabGroup>

/** The group the tab is in, if any. */
export const groupOf = (groups: Groups, tab: TabId) => groups.find((group) => group.tabs.includes(tab))

export const groupById = (groups: Groups, id: GroupId) => groups.find((group) => group.id === id)

/** `joining` go to the end of group `id`, leaving any other group they were in. */
export const joined = (groups: Groups, id: GroupId, joining: ReadonlyArray<TabId>): Groups =>
	groups.map((each) =>
		each.id === id
			? { ...each, tabs: [...each.tabs, ...joining] }
			: { ...each, tabs: each.tabs.filter((tab) => !joining.includes(tab)) },
	)

/** The tabs leave their groups, which stay, even empty, for tabs to join again. */
export const ungrouped = (groups: Groups, remove: ReadonlyArray<TabId>): Groups =>
	groups.map((each) => ({ ...each, tabs: each.tabs.filter((tab) => !remove.includes(tab)) }))

/** A closed tab leaves its group, and a group left with no tabs goes. */
export const withoutClosed = (groups: Groups, id: TabId): Groups =>
	groupOf(groups, id) === undefined
		? groups
		: groups.flatMap((group) => {
				if (!group.tabs.includes(id)) return [group]
				const members = group.tabs.filter((tab) => tab !== id)
				return members.length ? [{ ...group, tabs: members }] : []
			})

export const toggledCollapsed = (groups: Groups, id: GroupId): Groups =>
	groups.map((each) => (each.id === id ? { ...each, collapsed: !each.collapsed } : each))

export const withoutGroup = (groups: Groups, id: GroupId): Groups => groups.filter((each) => each.id !== id)

/** A restored tab comes back into its saved group, made again by the first of its tabs to come back. */
export const withRestored = (groups: Groups, saved: Omit<TabGroup, "tabs">, tab: TabId): Groups => {
	const known = groupById(groups, saved.id)
	return known === undefined
		? [...groups, { ...saved, tabs: [tab] }]
		: groups.map((group) => (group === known ? { ...group, tabs: [...group.tabs, tab] } : group))
}

/**
 * The groups as the sidebar shows them: each with its tabs still open, in its profile's sidebar order, none
 * empty. `orderOf` gives the order of the profile a tab is in, or none for a tab no longer open.
 */
export const shownGroups = (
	groups: Groups,
	orderOf: (tab: TabId) => ReadonlyArray<{ readonly id: TabId }> | undefined,
): Array<TabGroup> => {
	/** Each tab's place in its order, worked out once for all the groups of a profile. */
	const places = new Map<ReadonlyArray<{ readonly id: TabId }>, ReadonlyMap<TabId, number>>()
	const placesIn = (order: ReadonlyArray<{ readonly id: TabId }>) => {
		const known = places.get(order)
		if (known !== undefined) return known
		const made = new Map(order.map(({ id }, at) => [id, at]))
		places.set(order, made)
		return made
	}
	return groups.flatMap((group) => {
		const [first] = group.tabs
		const order = first === undefined ? undefined : orderOf(first)
		if (order === undefined) return []
		const at = placesIn(order)
		const ordered = [...new Set(group.tabs)]
			.filter((id) => at.has(id) && orderOf(id) !== undefined)
			.sort((a, b) => (at.get(a) ?? 0) - (at.get(b) ?? 0))
		return ordered.length === 0 ? [] : [{ ...group, tabs: ordered }]
	})
}
