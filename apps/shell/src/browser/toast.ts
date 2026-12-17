/**
 * The toast: what a shortcut did, said for a moment at the foot of the page (`Toast`), or the zoom readout
 * in the tab's top right corner. It shows in the overlay's view, fitted around it while nothing else is
 * over the page (`fitToast` in `browser.ts`), and stays fitted while it animates away. Its state is in
 * cells, so showing and hiding it sends the UI the state.
 */
import type { Toast, ToastKind } from "@bark/protocol"
import { Effect } from "effect"
import type { Timer } from "../timers.ts"
import type { Cell } from "./cell.ts"

/** How long a toast shows, and how long its exit (`.toast-layer.leaving`) has before its view goes. */
export const TOAST_MS = 2000
const TOAST_EXIT_MS = 200

export interface ToastOptions {
	readonly cell: <A>(initial: A) => Cell<A>
	/** Hides the toast once it has shown long enough, then lowers its view once its exit is over. */
	readonly timer: Timer
	/** Whether an overlay is open: it says what it did itself, and no toast shows over it. */
	readonly overlayOpen: () => boolean
	/** Whether the overlay's view is fitted around the toast now. */
	readonly fitted: () => boolean
	/** Fits the overlay's view to what it shows now: the toast, the link preview, or neither. */
	readonly fit: () => void
	readonly layout: () => void
}

export const makeToast = ({ cell, timer, overlayOpen, fitted, fit, layout }: ToastOptions) => {
	/**
	 * The toast to show, from when a shortcut asks for it until it has shown long enough. It waits while an
	 * overlay animates away (Copy URL picked in the palette), and shows once that is over.
	 */
	const toast = cell<Toast | null>(null)
	/** The toast is animating away in the overlay view (`hide`), which stays fitted around it. */
	const exiting = cell(false)
	/** Whether the last toast was the zoom readout, which sits in the tab's top right corner, not its foot. */
	const inCorner = cell(false)
	/** Counts every toast's id, a Little Arc's too, so the UI sees each new one rise. */
	let lastId = 0

	/** The toast leaves; its view stays fitted around it while it animates away. */
	const hide = () => {
		toast.set(null)
		if (!fitted()) return
		// Until it has gone, the view is the toast's: a link hovered meanwhile waits for it.
		exiting.set(true)
		timer.restart(
			TOAST_EXIT_MS,
			Effect.sync(() => {
				exiting.set(false)
				fit()
			}),
		)
	}

	const place = (corner: boolean) => {
		exiting.set(false)
		const moved = inCorner.get() !== corner
		inCorner.set(corner)
		timer.restart(TOAST_MS, Effect.sync(hide))
		fit()
		// Already fitted to a toast in the other place, the view moves to this one's.
		if (moved && fitted()) layout()
	}

	return {
		current: toast.get,
		exiting: exiting.get,
		inCorner: inCorner.get,
		/** The next toast's id. */
		nextId: () => ++lastId,
		/**
		 * Says what a shortcut did; `words` fill in a shortcut's keys and action, or how many tabs Pause All
		 * Media paused.
		 */
		show: (kind: ToastKind, words: Pick<Toast, "keys" | "title" | "count"> = {}) => {
			// An open overlay says what it did itself (the site controls' Copy Link turns to Copied).
			if (overlayOpen()) return
			toast.set({ id: ++lastId, kind, ...words })
			place(false)
		},
		/**
		 * Shows the page's zoom in the tab's top right corner, as Arc does. Pressed again while it shows, the
		 * readout keeps its place (and its id, so it does not rise again) and only its number changes.
		 */
		showZoom: (zoom: number) => {
			if (overlayOpen()) return
			if (toast.get()?.kind !== "Zoomed") lastId += 1
			toast.set({ id: lastId, kind: "Zoomed", zoom })
			place(true)
		},
		hide,
		/** An overlay opening takes the toast's view, and the toast goes with it at once. */
		drop: () => {
			toast.set(null)
			exiting.set(false)
		},
	}
}
