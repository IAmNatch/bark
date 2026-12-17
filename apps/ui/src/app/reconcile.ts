/**
 * How the sidebar's own state follows a new state from the shell (`ChangedBrowserState` in `App.ts`): what of
 * a drag, a hover, the picks and a rename in progress still holds once the state has moved on.
 */
import { type BrowserState, hasOverlay, type TabId } from "@bark/protocol"

/** Whether `state` shows the same profile as `before`. */
export const sameProfile = (before: BrowserState | null, state: BrowserState) =>
	before?.activeProfileId === state.activeProfileId

/**
 * A drop on the page's edge can take the dragged row away before its `dragend` comes, which then never does:
 * the drag is over once the edges stop taking it. Going over to another profile mid-drag ends the edges
 * too, and the drag goes on.
 */
export const endedSplitDrop = (before: BrowserState | null, state: BrowserState) =>
	hasOverlay(before, "SplitDrop") && !hasOverlay(state, "SplitDrop") && sameProfile(before, state)

/** The way back to a pinned page goes with the page it led from, its `pointerleave` with it. */
export const keptPinHover = (pinHover: TabId | null, state: BrowserState) =>
	pinHover !== null &&
	state.renamingTab !== pinHover &&
	state.tabs.some((tab) => tab.id === pinHover && tab.zone === "Pinned" && tab.away)
		? pinHover
		: null

/** What the shell says is being renamed, unless the rename already ended here and the shell has not heard. */
export const stillRenaming = <Id>(shell: Id | null, ended: Id | null) => (shell === ended ? null : shell)

/** What a rename in the sidebar does as the shell names what is being renamed. */
export type RenameStep<Id> =
	| { readonly _tag: "Unchanged" }
	/** None is any more: the name being typed goes. */
	| { readonly _tag: "Cleared" }
	/** A new one, chosen to rename: its name is selected, to type over. */
	| { readonly _tag: "Started"; readonly id: Id }

/**
 * `shell` is what the shell says is being renamed; `renaming` what the sidebar is renaming, and `ended` one
 * it has finished that the shell has not heard of yet.
 */
export const renameStep = <Id>(shell: Id | null, renaming: Id | null, ended: Id | null): RenameStep<Id> => {
	if (shell === null)
		return renaming === null && ended === null ? { _tag: "Unchanged" } : { _tag: "Cleared" }
	return shell === renaming || shell === ended ? { _tag: "Unchanged" } : { _tag: "Started", id: shell }
}
