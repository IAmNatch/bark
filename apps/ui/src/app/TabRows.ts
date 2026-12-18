/**
 * The sidebar's tab rows (`App.ts`): the Favorites' tiles, the Today and Pinned tabs' rows, a split's one
 * row, and Today's groups. Each row is a drag source and a drop target, and says where a drop on it lands.
 * Rows are kept between renders while nothing they draw from changed (`row-cache.ts`).
 */
import {
	FolderId,
	GroupId,
	type Split,
	SplitId,
	splitOf,
	type Tab,
	TAB_NAME_MAX,
	type TabGroup,
	TabId,
} from "@bark/protocol"
import type { View } from "@effect/ui"
import { Match } from "effect"
import { Dragged, DropSlot, slotOnPinnedTab } from "../pinned.ts"
import { makeRowCache } from "../row-cache.ts"
import { TAB_DRAG } from "../SplitDrop.ts"
import { titleOf } from "../tabs.ts"
import {
	DragGhostCard,
	FavoriteGapSlot,
	FavoriteTileItem,
	InlineNameField,
	SplitTabRowItem,
	TabGroupItem,
	TabList,
	TabRenameSlot,
	TabRowItem,
} from "../tessera/chrome-tabs.ts"
import { AppMessage, FOLDER_DRAG, type H, SHARED_DRAG, TabNameInput } from "./def.ts"

/** What a drop of the sidebar's own drag on `slot` says: the tab or folder it carries, landing there. */
export const droppedOn = (data: Readonly<Record<string, string>>, slot: DropSlot) => {
	const tab =
		data[TAB_DRAG] ?? (slot._tag === "Zone" && slot.zone === "Favorite" ? data[SHARED_DRAG] : undefined)
	const folder = data[FOLDER_DRAG]
	if (tab !== undefined)
		return AppMessage.Dropped({ item: Dragged.cases.Tab.make({ id: TabId.make(tab) }), slot })
	if (folder !== undefined)
		return AppMessage.Dropped({ item: Dragged.cases.Folder.make({ id: FolderId.make(folder) }), slot })
	return undefined
}

/** A click on a tab: plain selects, ⌘ toggles pick, ⇧ picks a range. */
const clickedTab =
	(id: TabId) =>
	({ meta, shift }: { readonly meta: boolean; readonly shift: boolean }) =>
		meta
			? AppMessage.CommandClickedTab({ id })
			: shift
				? AppMessage.ShiftClickedTab({ id })
				: AppMessage.ClickedTab({ id })

/** Inline rename field for a Favorite or Pinned tab. */
export const TabNameField = (h: H, tab: Tab, typed: string | null) =>
	h
		.extension(InlineNameField, {
			kind: "tab",
			placeholder: tab.title === "" ? "Tab Name" : tab.title,
			maxLength: TAB_NAME_MAX,
			value: typed ?? titleOf(tab),
		})
		.ref(TabNameInput)
		.on("change", ({ value }) => AppMessage.TypedTabName({ value }))
		.on("submit", () => AppMessage.PressedEnterInTabName())
		.on("escape", () => AppMessage.PressedEscapeInTabName())
		.on("blur", () => AppMessage.BlurredTabName())

export interface Box {
	readonly x: number
	readonly y: number
	readonly width: number
	readonly height: number
}

/** Where a drop on a row of `span` tabs from `index` lands: before them, or after them. */
const slotIndex = (box: Box, index: number, axis: "x" | "y", span = 1) =>
	(axis === "x" ? box.x < box.width / 2 : box.y < box.height / 2) ? index : index + span

/** How far down its box the pointer is, from 0 at the top to 1 at the bottom. */
export const fractionOf = (box: Box) => (box.height <= 0 ? 0.5 : box.y / box.height)

type DropEdge = "none" | "before" | "after"
export type DropState = "none" | "before" | "after" | "onto"

const dropEdgeOf = (
	slot: DropSlot | null,
	zone: "Favorite" | "Today",
	index: number,
	last: boolean,
	span = 1,
): DropEdge =>
	slot?._tag !== "Zone" || slot.zone !== zone
		? "none"
		: slot.index === index
			? "before"
			: last && slot.index === index + span
				? "after"
				: "none"

/** The drop indicator state for a Pinned row (before, after, onto, or none). */
export const pinnedDropState = (
	slot: DropSlot | null,
	folder: FolderId | null,
	index: number,
	last: boolean,
	id: string,
	span = 1,
): DropState =>
	slot === null
		? "none"
		: Match.valueTags(slot, {
				Pinned: (at): DropState =>
					at.folder !== folder
						? "none"
						: at.index === index
							? "before"
							: last && at.index === index + span
								? "after"
								: "none",
				Onto: ({ tab }): DropState => (tab === id ? "onto" : "none"),
				Into: (): DropState => "none",
				Zone: (): DropState => "none",
			})

/** What a profile's pane draws its tabs with. */
export interface Pane {
	readonly activeTabId: TabId | null
	readonly shownTabId: TabId | null
	readonly dropSlot: DropSlot | null
	readonly dragging: Dragged | null
	readonly renaming: FolderId | null
	readonly folderName: string | null
	readonly renamingTab: TabId | null
	readonly tabName: string | null
	readonly pinHover: TabId | null
	readonly driving: ReadonlyArray<TabId>
	readonly splits: ReadonlyArray<Split>
	readonly picks: ReadonlyArray<TabId>
	readonly lifted: ReadonlyArray<TabId>
	readonly folded?: boolean
	readonly folds: boolean
	readonly hoveredFolder: FolderId | null
	readonly openedBehind: TabId | null
}

const drivenOf = (pane: Pane, tab: Tab) => pane.driving.includes(tab.id)

const rowDeps = (tab: Tab, pane: Pane, drop: DropState, index: number) => [
	index,
	tab.id === pane.activeTabId,
	pane.picks.includes(tab.id),
	pane.lifted.includes(tab.id),
	tab.id === pane.shownTabId,
	tab.id === pane.openedBehind,
	tab.id === pane.renamingTab && `edit:${pane.tabName ?? ""}`,
	tab.id === pane.pinHover,
	drivenOf(pane, tab),
	drop,
]

/** A row of the sidebar's lists. */
export type Row = View.ElementBuilder<AppMessage, never, any, any>

const keptFavorites = makeRowCache<Row>()
const keptToday = makeRowCache<Row>()
const keptPinned = makeRowCache<Row>()

export const FavoriteTile = (h: H, tab: Tab, index: number, count: number, pane: Pane) => {
	const drop = dropEdgeOf(pane.dropSlot, "Favorite", index, index === count - 1)
	return keptFavorites(tab.id, tab, rowDeps(tab, pane, drop, index), () =>
		FavoriteTileOf(h, tab, index, pane, drop),
	)
}

/** Another profile's Favorite shared into the Favorites grid. */
export const SharedFavoriteTile = (
	h: H,
	tab: Tab,
	index: number,
	count: number,
	pane: Pane,
	owner: string,
	local: Tab | undefined,
) => {
	const slot = (box: Box) =>
		DropSlot.cases.Zone.make({ zone: "Favorite", index: slotIndex(box, index, "x") })
	return h
		.extension(FavoriteTileItem, {
			tabId: local?.id ?? tab.id,
			dragId: tab.id,
			shared: true,
			title: titleOf(tab),
			label: `${titleOf(tab)} — Shared from ${owner}`,
			favicon: tab.favicon,
			tint: tab.tint,
			active: local !== undefined && local.id === pane.activeTabId,
			current: local !== undefined && local.id === pane.shownTabId,
			lifted: pane.lifted.includes(tab.id),
			driven: local !== undefined && drivenOf(pane, local),
			loading: local?.loading === true,
			dropEdge: dropEdgeOf(pane.dropSlot, "Favorite", index, index === count - 1),
		})
		.key(tab.id)
		.on("select", () => AppMessage.ClickedSharedFavorite({ id: tab.id }))
		.on("dragStart", () => AppMessage.StartedDraggingSharedFavorite({ id: tab.id }))
		.on("dragEnd", () => AppMessage.EndedDragging())
		.on("middleClick", () =>
			local !== undefined ? AppMessage.MiddleClickedTab({ id: local.id }) : undefined,
		)
		.on("contextMenu", ({ x, y }) => AppMessage.RightClickedTab({ id: tab.id, x, y }))
		.on("dragOver", (box) => AppMessage.DraggedOver({ slot: slot(box) }))
		.on("drop", (box) => droppedOn(box.data, slot(box)))
}

const FavoriteTileOf = (h: H, tab: Tab, index: number, pane: Pane, dropEdge: DropEdge): Row => {
	const slot = (box: Box) =>
		DropSlot.cases.Zone.make({ zone: "Favorite", index: slotIndex(box, index, "x") })
	return h
		.extension(FavoriteTileItem, {
			tabId: tab.id,
			dragId: tab.id,
			shared: false,
			title: titleOf(tab),
			label: titleOf(tab),
			favicon: tab.favicon,
			tint: tab.tint,
			active: tab.id === pane.activeTabId,
			current: tab.id === pane.shownTabId,
			lifted: pane.lifted.includes(tab.id),
			driven: drivenOf(pane, tab),
			loading: tab.loading,
			dropEdge,
		})
		.key(tab.id)
		.on("select", clickedTab(tab.id))
		.on("dragStart", () => AppMessage.StartedDraggingTab({ id: tab.id }))
		.on("dragEnd", () => AppMessage.EndedDragging())
		.on("middleClick", () => AppMessage.MiddleClickedTab({ id: tab.id }))
		.on("contextMenu", ({ x, y }) => AppMessage.RightClickedTab({ id: tab.id, x, y }))
		.on("dragOver", (box) => AppMessage.DraggedOver({ slot: slot(box) }))
		.on("drop", (box) => droppedOn(box.data, slot(box)))
}

const TabRow = (h: H, tab: Tab, index: number, count: number, pane: Pane) => {
	const drop = dropEdgeOf(pane.dropSlot, "Today", index, index === count - 1)
	return keptToday(tab.id, tab, rowDeps(tab, pane, drop, index), () =>
		TabRowOf(h, tab, pane, drop, (box) =>
			DropSlot.cases.Zone.make({ zone: "Today", index: slotIndex(box, index, "y") }),
		),
	)
}

export const PinnedTabRow = (
	h: H,
	tab: Tab,
	folder: FolderId | null,
	index: number,
	count: number,
	pane: Pane,
	onto?: DropSlot,
) => {
	const drop: DropState =
		onto === undefined
			? pinnedDropState(pane.dropSlot, folder, index, index === count - 1, tab.id)
			: "none"
	const folds = pane.folds
	const deps = [
		...rowDeps(tab, pane, drop, index),
		folder,
		pane.dragging,
		folds,
		onto && JSON.stringify(onto),
	]
	return keptPinned(tab.id, tab, deps, () =>
		TabRowOf(
			h,
			tab,
			pane,
			drop,
			(box) => onto ?? slotOnPinnedTab(tab, folder, index, fractionOf(box), pane.dragging, folds),
		),
	)
}

const closeOf = (tab: Tab, active: boolean): "Keep" | "Archive" | "Close" =>
	tab.zone !== "Pinned" ? "Close" : active || tab.away ? "Keep" : "Archive"

const TabRowOf = (h: H, tab: Tab, pane: Pane, dropState: DropState, slotAt: (box: Box) => DropSlot): Row => {
	const current = tab.id === pane.shownTabId
	const pin = tab.zone === "Pinned" && tab.away ? tab.pin : null
	const renaming = pane.renamingTab === tab.id
	return h
		.extension(TabRowItem, {
			tabId: tab.id,
			zone: tab.zone === "Pinned" ? "Pinned" : "Today",
			title: titleOf(tab),
			url: tab.url,
			favicon: tab.favicon,
			active: tab.id === pane.activeTabId,
			current,
			picked: pane.picks.includes(tab.id),
			lifted: pane.lifted.includes(tab.id),
			openedBehind: tab.id === pane.openedBehind,
			driven: drivenOf(pane, tab),
			loading: tab.loading,
			folded: pane.folded === true,
			dropState,
			closeAction: closeOf(tab, current),
			pinAway:
				pin === null
					? null
					: {
							url: pin.url,
							title: pin.title,
							favicon: pin.favicon,
							hovered: pane.pinHover === tab.id,
						},
			sound: tab.muted ? "muted" : tab.audible ? "audible" : "none",
			renaming,
		})
		.key(tab.id)
		.on("select", clickedTab(tab.id))
		.on("doubleClick", () => AppMessage.DoubleClickedTab({ id: tab.id }))
		.on("close", () => AppMessage.ClickedCloseTab({ id: tab.id }))
		.on("archive", () => AppMessage.ClickedRemoveTab({ id: tab.id }))
		.on("pinHome", () => AppMessage.ClickedPinHome({ id: tab.id }))
		.on("enterPinHome", () => AppMessage.EnteredPinHome({ id: tab.id }))
		.on("leavePinHome", () => AppMessage.LeftPinHome({ id: tab.id }))
		.on("toggleSound", () => AppMessage.ClickedTabSound({ id: tab.id }))
		.on("middleClick", () => AppMessage.MiddleClickedTab({ id: tab.id }))
		.on("contextMenu", ({ x, y }) => AppMessage.RightClickedTab({ id: tab.id, x, y }))
		.on("dragStart", () => AppMessage.StartedDraggingTab({ id: tab.id }))
		.on("dragEnd", () => AppMessage.EndedDragging())
		.on("dragOver", (box) => AppMessage.DraggedOver({ slot: slotAt(box) }))
		.on("drop", (box) => droppedOn(box.data, slotAt(box)))
		.children(
			renaming &&
				h
					.extension(TabRenameSlot, { title: titleOf(tab), favicon: tab.favicon, current })
					.key("tab-rename")
					.children(TabNameField(h, tab, pane.tabName)),
		)
}

/** A split's tabs as one row, in Today or Pinned. */
export const SplitRow = (
	h: H,
	first: Tab,
	members: ReadonlyArray<Tab>,
	pane: Pane,
	dropState: DropState,
	slotAt: (box: Box) => DropSlot,
): Row =>
	h
		.extension(SplitTabRowItem, {
			firstTabId: first.id,
			zone: first.zone === "Pinned" ? "Pinned" : "Today",
			active: members.some((tab) => tab.id === pane.activeTabId),
			dropState,
			members: members.map((tab) => ({
				id: tab.id,
				title: titleOf(tab),
				url: tab.url,
				favicon: tab.favicon,
				focused: tab.id === pane.activeTabId,
				current: tab.id === pane.shownTabId,
				picked: pane.picks.includes(tab.id),
				lifted: pane.lifted.includes(tab.id),
				driven: drivenOf(pane, tab),
				loading: tab.loading,
			})),
		})
		.key(`split-${first.id}`)
		.on("select", ({ id, meta, shift }) => clickedTab(TabId.make(id))({ meta, shift }))
		.on("close", ({ id }) => AppMessage.ClickedCloseTab({ id: TabId.make(id) }))
		.on("middleClick", ({ id }) => AppMessage.MiddleClickedTab({ id: TabId.make(id) }))
		.on("contextMenu", ({ id, x, y }) => AppMessage.RightClickedTab({ id: TabId.make(id), x, y }))
		.on("dragStart", ({ id }) => AppMessage.StartedDraggingTab({ id: TabId.make(id) }))
		.on("dragEnd", () => AppMessage.EndedDragging())
		.on("dragOver", (box) => AppMessage.DraggedOver({ slot: slotAt(box) }))
		.on("drop", (box) => droppedOn(box.data, slotAt(box)))

/** What a dragged tab looks like under the pointer: a row over Pinned and Today, a tile over Favorites. */
export type CarriedAs = "Row" | "Tile"

export const carriedAs = (dropSlot: DropSlot | null, from: Tab["zone"]): CarriedAs =>
	dropSlot === null
		? from === "Favorite"
			? "Tile"
			: "Row"
		: dropSlot._tag === "Zone" && dropSlot.zone === "Favorite"
			? "Tile"
			: "Row"

/** The floating card carried under the pointer during a tab drag. */
export const DragGhost = (h: H, tab: Tab, drawn: CarriedAs, count: number, favorites: number) =>
	h
		.extension(DragGhostCard, {
			tabId: tab.id,
			title: titleOf(tab),
			favicon: tab.favicon,
			shape: drawn,
			count,
			favorites,
		})
		.key("drag-ghost")

/** The placeholder tile in Favorites while a dragged tab hovers over it. */
export const FavoriteGap = (h: H, slot: DropSlot) =>
	h
		.extension(FavoriteGapSlot, {})
		.key("favorite-gap")
		.on("dragOver", () => AppMessage.DraggedOver({ slot }))
		.on("drop", ({ data }) => droppedOn(data, slot))

/** The split's tabs among `listed`, in the split's order, when every one of them is there. */
export const splitAmong = (pane: Pane, tab: Tab, listed: ReadonlyArray<Tab>) => {
	const split = splitOf(pane.splits, tab.id)
	if (split === undefined) return undefined
	const members = split.tabs.flatMap((id) => listed.find((each) => each.id === id) ?? [])
	const first = members[0]
	return first === undefined || members.length < split.tabs.length ? undefined : { split, first, members }
}

const rowOf = (
	h: H,
	tab: Tab,
	index: number,
	listed: ReadonlyArray<Tab>,
	pane: Pane,
	drawn: Set<SplitId>,
): Array<Row> => {
	const found = splitAmong(pane, tab, listed)
	if (found === undefined) return [TabRow(h, tab, index, listed.length, pane)]
	if (drawn.has(found.split.id)) return []
	drawn.add(found.split.id)
	const span = found.members.length
	return [
		SplitRow(
			h,
			found.first,
			found.members,
			pane,
			dropEdgeOf(pane.dropSlot, "Today", index, index + span === listed.length, span),
			(box) => DropSlot.cases.Zone.make({ zone: "Today", index: slotIndex(box, index, "y", span) }),
		),
	]
}

/** The Today tabs, with each group's tabs drawn together under its header. */
export const TodayRows = (
	h: H,
	today: ReadonlyArray<Tab>,
	groups: ReadonlyArray<TabGroup>,
	pane: Pane,
): Array<Row> => {
	if (groups.length === 0 && pane.splits.length === 0)
		return today.map((tab, index) => TabRow(h, tab, index, today.length, pane))
	const byTab = new Map<string, TabGroup>()
	for (const group of groups) for (const id of group.tabs) if (!byTab.has(id)) byTab.set(id, group)
	const grouped = new Map<GroupId, Array<{ each: Tab; at: number }>>()
	today.forEach((each, at) => {
		const group = byTab.get(each.id)
		if (!group) return
		const members = grouped.get(group.id) ?? []
		members.push({ each, at })
		grouped.set(group.id, members)
	})
	const drawn = new Set<GroupId>()
	const splitsDrawn = new Set<SplitId>()
	return today.flatMap((tab, index): Array<Row> => {
		const group = byTab.get(tab.id)
		if (group === undefined) return rowOf(h, tab, index, today, pane, splitsDrawn)
		if (drawn.has(group.id)) return []
		drawn.add(group.id)
		const members = grouped.get(group.id) ?? []
		return [
			h
				.extension(TabGroupItem, {
					name: group.name,
					color: group.color,
					collapsed: group.collapsed,
					count: members.length,
				})
				.key(`group:${group.id}`)
				.on("toggle", () => AppMessage.ClickedGroupHeader({ id: group.id }))
				.on("close", () => AppMessage.ClickedCloseGroup({ id: group.id }))
				.children(
					!group.collapsed &&
						h
							.extension(TabList, { kind: "group" })
							.key("tabs")
							.children(
								members.flatMap(({ each, at }) =>
									rowOf(h, each, at, today, pane, splitsDrawn),
								),
							),
				),
		]
	})
}
