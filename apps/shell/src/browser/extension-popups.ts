/**
 * The extension popup the browser shows over its window (`ExtensionPopup.shown`), hanging from its button
 * (`popupBounds`), until it closes itself, its button is clicked again, or the person presses a page or goes
 * to another tab. Which one shows is in a cell, so showing and losing it sends the UI the state. Agents hear
 * of each popup a profile that is not Private opens (`onPopup`). While it shows, it follows the size its
 * page asks for (`FOLLOW_EVERY`), as Chrome's do: a popup that draws its content after it loads is not cut.
 */
import type { ExtensionPopup, Page, PageEvent, Session, View } from "@bark/engine"
import type { Rect } from "@bark/protocol"
import { Duration, Effect, type Fiber, Predicate, type Scope } from "effect"
import { popupBounds } from "../extension-popup.ts"
import type { Cell } from "./cell.ts"

/** How often the popup on screen is measured again. */
export const FOLLOW_EVERY = Duration.millis(200)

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
	readonly runFork: <A, E>(effect: Effect.Effect<A, E>) => Fiber.Fiber<A, E>
}

export const makeExtensionPopups = ({
	cell,
	content,
	watch,
	layout,
	tearingDown,
	runFork,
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
		const measure = opened.measure
		if (measure !== undefined) runFork(follow(view, measure, { anchor, alignment }))
	}

	/** Measures the popup again while it shows, and lays it out again when its page asks for another size. */
	const follow = (
		view: View,
		measure: () => Effect.Effect<{ readonly width: number; readonly height: number } | undefined>,
		hung: {
			readonly anchor: Rect
			readonly alignment: NonNullable<ExtensionPopup["shown"]>["alignment"]
		},
	) =>
		Effect.gen(function* () {
			let size: { readonly width: number; readonly height: number } | undefined
			const showing = () => shown.get()?.view === view && !view.page.isDestroyed() && !tearingDown()
			while (showing()) {
				yield* Effect.sleep(FOLLOW_EVERY)
				const asked = yield* measure()
				const now = shown.get()
				if (asked === undefined || now?.view !== view || !showing()) continue
				if (size !== undefined && size.width === asked.width && size.height === asked.height) continue
				size = asked
				const bounds = popupBounds({ ...hung, size: asked, content: content() })
				if (
					bounds.x === now.bounds.x &&
					bounds.y === now.bounds.y &&
					bounds.width === now.bounds.width &&
					bounds.height === now.bounds.height
				)
					continue
				view.setBounds(bounds)
				shown.set({ ...now, bounds })
				layout()
			}
		})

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
