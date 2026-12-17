/**
 * The extension popup the browser shows over its window (`ExtensionPopup.shown`), hanging from its button
 * (`popupBounds`), until it closes itself, its button is clicked again, or the person presses a page or goes
 * to another tab. Which one shows is in a cell, so showing and losing it sends the UI the state. Agents hear
 * of each popup a profile that is not Private opens (`onPopup`).
 */
import type { ExtensionPopup, Page, PageEvent, Session, View } from "@bark/engine"
import type { Rect } from "@bark/protocol"
import { Effect, Predicate, type Scope } from "effect"
import { popupBounds } from "../extension-popup.ts"
import type { Cell } from "./cell.ts"

type PopupListener = (session: Session, popup: ExtensionPopup, scope: Scope.Scope) => void

interface ShownPopup {
	readonly popup: ExtensionPopup
	readonly view: View
	readonly bounds: Rect
}

export interface ExtensionPopupsOptions {
	readonly cell: <A>(initial: A) => Cell<A>
	/** The window's content size, which the popup is kept inside. */
	readonly content: () => { readonly width: number; readonly height: number }
	/** Runs `handle` on each of the page's events. */
	readonly watch: (page: Page, handle: (event: PageEvent) => Effect.Effect<void>) => void
	/** Lays the views out again, the floating sidebar's cover with them: the popup is whole over it. */
	readonly layout: () => void
	readonly tearingDown: () => boolean
}

export const makeExtensionPopups = ({
	cell,
	content,
	watch,
	layout,
	tearingDown,
}: ExtensionPopupsOptions) => {
	const shown = cell<ShownPopup | undefined>(undefined)
	const listeners = new Set<PopupListener>()

	/** Puts the popup over the window, hanging from its button within the window (`popupBounds`). */
	const show = (popup: ExtensionPopup) => {
		const opened = popup.shown
		if (opened === undefined || tearingDown()) return
		const before = shown.get()
		shown.set(undefined)
		if (before !== undefined && before.popup !== popup) before.popup.close()
		const { view, anchor, alignment, size } = opened
		view.setBorderRadius(10)
		const bounds = popupBounds({ anchor, alignment, size, content: content() })
		view.setBounds(bounds)
		shown.set({ popup, view, bounds })
		watch(view.page, (event) =>
			Effect.sync(() => {
				// It closed itself (`window.close()`), or its button closed it.
				if (Predicate.isTagged(event, "Destroyed") && shown.get()?.view === view) {
					shown.set(undefined)
					layout()
				}
			}),
		)
		// Over the floating sidebar it opened from, it is not cut, and it holds the sidebar out.
		layout()
		view.page.focus()
	}

	return {
		/** The popup's view, while one shows. */
		view: () => shown.get()?.view,
		/** Where the popup on screen is in the window, in points: nothing when none is. */
		bounds: () => shown.get()?.bounds,
		/** The popup on screen loses the focus: it closes, unless an agent holds it (`ExtensionPopup.hold`). */
		dismiss: () => shown.get()?.popup.shown?.dismiss(),
		/** A profile's extension opened a popup: it shows, and agents hear of it unless the profile is Private. */
		opened: (session: Session, popup: ExtensionPopup, scope: Scope.Scope, isPrivate: boolean) => {
			show(popup)
			if (isPrivate) return
			for (const listener of listeners) listener(session, popup, scope)
		},
		/** Hears each popup opened from now on, until the returned function is called. */
		onPopup: (listener: PopupListener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
	}
}
