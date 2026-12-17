/**
 * The browser's own menus, drawn by the UI in the overlay's view (`Menu.ts`): opened from the site controls
 * they show over them, anywhere else they are the overlay. A row chosen comes back as `ChooseMenuItem`, and
 * only then is what it does run. The open menu is in a cell, so opening and closing it sends the UI the state.
 */
import type { MenuItem } from "@bark/engine/desktop"
import { MenuId, type OpenMenu, Overlay } from "@bark/protocol"
import { Match } from "effect"
import { buildMenu } from "../bark-menus.ts"
import type { Cell } from "./cell.ts"

export interface MenusOptions {
	readonly cell: <A>(initial: A) => Cell<A>
	readonly overlay: () => Overlay | null
	/** Whether the overlay's view took the keyboard as it opened. */
	readonly overlayKeyboard: () => boolean
	readonly openOverlay: (next: Overlay) => void
	readonly closeOverlay: () => void
	/** Gives the overlay's view the keyboard. */
	readonly focus: () => void
	/** The keyboard goes back to where an overlay that did not take it left it. */
	readonly giveBackKeyboard: () => void
	/** The window's content size, which the UI fits the menu in. */
	readonly viewport: () => { readonly width: number; readonly height: number }
	/** Whether the host has no menus of its own to pop up, and the browser draws them. */
	readonly drawsMenus: () => boolean
	/** Pops up the system's menu at the pointer. */
	readonly popup: (items: ReadonlyArray<MenuItem>) => void
}

export const makeMenus = ({
	cell,
	overlay,
	overlayKeyboard,
	openOverlay,
	closeOverlay,
	focus,
	giveBackKeyboard,
	viewport,
	drawsMenus,
	popup,
}: MenusOptions) => {
	/** The menu that is open. */
	const menu = cell<OpenMenu | null>(null)
	/** What each of the open menu's rows runs. */
	let runs: ReadonlyMap<number, () => void> = new Map()
	/** The menu, drawn over an overlay that had left the keyboard where it was, took it for itself. */
	let tookKeyboard = false
	let lastId = 0

	/** Forgets the menu; says whether it had taken the keyboard. */
	const drop = () => {
		menu.set(null)
		runs = new Map()
		const took = tookKeyboard
		tookKeyboard = false
		return took
	}

	/** Opens one of the browser's own menus at `x`, `y` in the window; `over` an open overlay, if asked. */
	const show = (label: string, items: ReadonlyArray<MenuItem>, x: number, y: number, over = false) => {
		const built = buildMenu(items)
		lastId += 1
		menu.set({ id: MenuId.make(lastId), label, x, y, viewport: viewport(), items: built.entries })
		runs = built.runs
		const shown = overlay()
		if (!Overlay.guards.SiteControls(shown) && !(over && shown !== null))
			return openOverlay(Overlay.cases.Menu.make({}))
		// Over an overlay that left the keyboard with the page (a peek, the prompt), the menu takes it,
		// as the overlay it would otherwise be does, until it closes.
		if (!overlayKeyboard() && !tookKeyboard) {
			tookKeyboard = true
			focus()
		}
	}

	/** Closes the open menu: the overlay with it when the menu was the overlay. */
	const close = () => {
		if (menu.get() === null) return
		const took = drop()
		Match.value(overlay()).pipe(
			Match.tag("Menu", closeOverlay),
			Match.orElse(() => {
				if (took) giveBackKeyboard()
			}),
		)
	}

	return {
		current: menu.get,
		drop,
		show,
		/**
		 * A menu the system pops up at the pointer, where it has one to show. A host that has none draws it
		 * as one of the browser's own, at `x`, `y` in the window, and as the system's would be, over
		 * whatever is open (Settings' profiles, the downloads) rather than in its place.
		 */
		popup: (label: string, items: ReadonlyArray<MenuItem>, x: number, y: number) =>
			drawsMenus() ? show(label, items, x, y, true) : popup(items),
		close,
		/** Runs the row the menu `id` was asked for, once the menu is closed; a menu since gone runs nothing. */
		choose: (id: MenuId, item: number) => {
			if (menu.get()?.id !== id) return
			const run = runs.get(item)
			close()
			run?.()
		},
		dismiss: (id: MenuId) => {
			if (menu.get()?.id === id) close()
		},
	}
}
