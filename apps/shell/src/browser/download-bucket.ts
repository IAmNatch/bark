/**
 * The download bucket as the browser has it: every profile's downloads in the one Downloads folder and the
 * one bucket (`downloads.ts`), shown in the overlay, peeked at or all at once, with what the UI asks of
 * each download, and the control server's say over a download a driven tab starts.
 */
import type { HostWindow, Page, Session } from "@bark/engine"
import type { MenuItem } from "@bark/engine/desktop"
import { Overlay, type ProfileId, type Rect, type ToastKind } from "@bark/protocol"
import { Effect, Option } from "effect"
import { makeDownloads } from "../downloads.ts"
import type { CommandHandlers } from "./commands.ts"

export interface DownloadBucketOptions {
	readonly window: HostWindow
	/** The overlay's view, from which a download is dragged out. */
	readonly overlayPage: () => Page
	readonly currentOverlay: () => Overlay | null
	readonly openOverlay: (next: Overlay, takeKeyboard?: boolean) => void
	readonly closeOverlay: () => void
	/** Shows the browser's own menu, or the system's, labelled `label`, at `x`, `y` in the window. */
	readonly popupMenu: (label: string, items: ReadonlyArray<MenuItem>, x: number, y: number) => void
	/** Whether the page is a tab an agent drives, or one such a tab opened. */
	readonly driven: (contents: Page) => boolean
	/** The session a retry downloads in: the one with the partition, or the profile on screen's. */
	readonly sessionOf: (profile: ProfileId | undefined) => Session | undefined
	readonly showToast: (kind: ToastKind) => void
	readonly publish: () => void
}

export const makeDownloadBucket = Effect.fn("Browser.makeDownloadBucket")(function* ({
	window,
	overlayPage,
	currentOverlay,
	openOverlay,
	closeOverlay,
	popupMenu,
	driven,
	sessionOf,
	showToast,
	publish,
}: DownloadBucketOptions) {
	/**
	 * Asked before a download a driven tab starts; the control server sets it so the user decides.
	 * Without it, every download goes ahead.
	 */
	let admit: ((contents: Page) => Effect.Effect<boolean>) | null = null

	const downloads = yield* makeDownloads({
		window,
		onChange: publish,
		// Opening or showing a file takes the user to another app; the bucket has done its job.
		beforeMenuAction: closeOverlay,
		popupMenu: (items, x, y) => popupMenu("Download", items, x, y),
		onMissing: () => showToast("DownloadMissing"),
		// A download the session started has no page.
		admission: (contents) =>
			admit === null || contents === undefined || !driven(contents)
				? Option.none()
				: Option.some(admit(contents)),
		sessionOf,
	})

	/**
	 * Peeks at the downloads, or shows them all. A peek opens only over nothing else, so hovering the
	 * bucket never takes the place of the palette or a popover; showing them all again closes them.
	 */
	const open = (anchor: Rect | null, expanded: boolean) => {
		const shown = currentOverlay()
		const already = Overlay.guards.Downloads(shown) ? shown : null
		if (!expanded) {
			if (shown === null) openOverlay(Overlay.cases.Downloads.make({ anchor, expanded }), false)
			return
		}
		if (already?.expanded === true) return closeOverlay()
		openOverlay(Overlay.cases.Downloads.make({ anchor: anchor ?? already?.anchor ?? null, expanded }))
	}

	const commands: CommandHandlers<
		| "OpenDownloads"
		| "OpenDownload"
		| "RevealDownload"
		| "CancelDownload"
		| "RetryDownload"
		| "DragDownload"
		| "ShowDownloadMenu"
		| "OpenDownloadsFolder"
		| "ClearDownloads"
	> = {
		OpenDownloads: ({ anchor, expanded }) => open(anchor, expanded),
		OpenDownload: ({ id }) => {
			closeOverlay()
			downloads.open(id)
		},
		RevealDownload: ({ id }) => downloads.reveal(id),
		CancelDownload: ({ id }) => downloads.cancel(id),
		RetryDownload: ({ id }) => downloads.retry(id),
		DragDownload: ({ id }) => downloads.startDrag(id, overlayPage()),
		ShowDownloadMenu: ({ id, x, y }) => downloads.menu(id, x, y),
		OpenDownloadsFolder: () => {
			closeOverlay()
			downloads.openFolder()
		},
		ClearDownloads: () => downloads.forgetSince(0),
	}

	return {
		downloads,
		open,
		commands,
		/** Whether a download from a driven tab may go ahead: the control server asks the user. */
		admitWith: (gate: (contents: Page) => Effect.Effect<boolean>) => {
			admit = gate
		},
	}
})
