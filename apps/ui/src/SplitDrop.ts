/**
 * While a sidebar tab crosses a lone page, Rune carries the tab's saved image or its title. An edge
 * opens a preview and the middle cancels it. In a split, pane ends and gaps add a pane and the middle
 * replaces one. The shell fits this overlay to the page and removes it when the drag ends.
 */
import {
	BrowserState,
	type DropScene,
	hasOverlay,
	MAX_SPLIT_TABS,
	proposeSplitDrop,
	ShellCommand,
	SplitDropTarget,
	splitOf,
	type TabId,
} from "@bark/protocol"
import { Component, Subscription, UiSchema } from "@effect/ui"
import { Legacy as UI } from "@mapletechlabs/tessera/ui"
import { Equal, Match, Schema, Stream } from "effect"
import { send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { titleOf } from "./tabs.ts"
import { SplitDropOverlay } from "./tessera/overlays.ts"

/** The drag type a tab carries while it is dragged from the sidebar. */
export const TAB_DRAG = "application/x-bark-tab"

const Point = { x: Schema.Finite, y: Schema.Finite, width: Schema.Finite, height: Schema.Finite }

const SplitDropMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	MovedOver: Point,
	Left: {},
	Dropped: Point,
})

const SplitDropModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
})

const SplitDropDef = UI.core({
	name: "SplitDrop",
	model: SplitDropModel,
	message: SplitDropMessage,
})

/** The tab being dragged, while the page takes it. */
const draggedOf = (browser: BrowserState | null): TabId | null =>
	hasOverlay(browser, "SplitDrop") ? browser.overlay.tab : null

/** How many panes the page would show with the dragged tab in it, or `null` when it has no room. */
const panesWith = (browser: BrowserState, dragged: TabId): number | null => {
	const shown = splitOf(browser.splits, browser.activeTabId)?.tabs ?? [browser.activeTabId]
	if (shown.includes(dragged)) return shown.length
	return shown.length >= MAX_SPLIT_TABS ? null : shown.length + 1
}

/** What the page shows a tab dragged over it, `width` by `height`. */
export const dropSceneOf = (
	browser: BrowserState,
	dragged: TabId,
	width: number,
	height: number,
): DropScene => {
	const split = splitOf(browser.splits, browser.activeTabId)
	return {
		width,
		height,
		sizes: split?.sizes ?? [1],
		orientation: split?.orientation ?? "Horizontal",
		link: false,
		full: panesWith(browser, dragged) === null,
		sidebarLeft: browser.sidebarVisible,
	}
}

/** Where the dragged tab would land at the point, with the overlay's state, or `null` for nowhere. */
export const dropTargetAt = (
	browser: BrowserState,
	point: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): SplitDropTarget | null => {
	if (!hasOverlay(browser, "SplitDrop")) return null
	const scene = dropSceneOf(browser, browser.overlay.tab, point.width, point.height)
	return proposeSplitDrop(scene, point.x, point.y, browser.overlay.target) ?? null
}

/** Name the action inside the highlighted area, including swaps within an existing split. */
const previewOf = (browser: BrowserState, tab: TabId, target: SplitDropTarget) => {
	const split = splitOf(browser.splits, browser.activeTabId)
	const from = split?.tabs.indexOf(tab) ?? -1
	if (from >= 0 && (target.index === from || (target._tag === "Insert" && target.index === from + 1)))
		return null
	return SplitDropTarget.match(target, {
		Insert: ({ index, orientation }) => {
			const kind = "insert" as const
			if (split) return { kind, label: from >= 0 ? "Move pane" : "Add pane" }
			const [before, after] =
				orientation === "Horizontal" ? ["Split left", "Split right"] : ["Split above", "Split below"]
			return { kind, label: index === 0 ? before : after }
		},
		Replace: () => ({
			kind: "replace" as const,
			label: from >= 0 ? "Swap panes" : "Replace pane",
		}),
	})
}

const SplitDropNoDeps = SplitDropDef.make({
	init: () => ({ browser: null }),
	update: {
		ChangedBrowserState: ($, { state }) => $.evolve({ browser: state }),
		MovedOver: ($, point) => {
			const browser = $.model.browser
			if (browser === null || !hasOverlay(browser, "SplitDrop")) return $.model
			const target = dropTargetAt(browser, point)
			return Equal.equals(target, browser.overlay.target)
				? $.model
				: $.run(send(ShellCommand.cases.HoverSplitDrop.make({ target })))
		},
		Left: ($) =>
			hasOverlay($.model.browser, "SplitDrop") && $.model.browser.overlay.target !== null
				? $.run(send(ShellCommand.cases.HoverSplitDrop.make({ target: null })))
				: $.model,
		Dropped: ($, point) => {
			const browser = $.model.browser
			const dragged = draggedOf(browser)
			const target = browser === null ? null : dropTargetAt(browser, point)
			return dragged === null || target === null
				? $.model
				: $.run(send(ShellCommand.cases.DropInSplit.make({ id: dragged, target })))
		},
	},
	subscriptions: () => [
		Subscription.make(
			"browserState",
			Stream.unwrap(
				ShellBridge.useSync((bridge) => bridge.statesWhen((state) => hasOverlay(state, "SplitDrop"))),
			).pipe(Stream.map((state) => SplitDropMessage.ChangedBrowserState({ state }))),
		),
	],
	view: (h, model) => {
		const browser = model.browser
		const open = browser !== null && hasOverlay(browser, "SplitDrop")
		const tab = open ? browser.overlay.tab : null
		const target = open ? browser.overlay.target : null
		const carried =
			open && !splitOf(browser.splits, browser.activeTabId)
				? browser.tabs.find((each) => each.id === tab)
				: undefined
		const full =
			open &&
			tab !== null &&
			panesWith(browser, tab) === null &&
			(target === null || Match.valueTags(target, { Insert: () => true, Replace: () => false }))
		return h
			.extension(SplitDropOverlay, {
				open,
				full,
				maxTabs: MAX_SPLIT_TABS,
				card: carried ? { title: titleOf(carried), snapshot: carried.snapshot } : null,
				preview: open && target !== null ? previewOf(browser, browser.overlay.tab, target) : null,
				accepts: TAB_DRAG,
			})
			.on("dragover", (point) => SplitDropMessage.MovedOver(point))
			.on("dragleave", () => SplitDropMessage.Left())
			.on("drop", (point) => SplitDropMessage.Dropped(point))
	},
})

export const SplitDrop = SplitDropNoDeps.pipe(Component.provide(SendShellCommand.layer))
