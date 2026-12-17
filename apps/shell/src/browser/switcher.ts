/**
 * The tab switcher (⌃⇥): while ⌃ is held, a panel of the profile's recent tabs (`recent-tabs.ts`), which
 * shows only after a moment, so a tap switches before it does. Letting go of ⌃ goes to the card selected.
 */
import { Overlay, type TabId } from "@bark/protocol"
import { Effect } from "effect"
import { stepCard } from "../recent-tabs.ts"
import type { Timer } from "../timers.ts"

export interface SwitcherOptions {
	readonly timer: Timer
	/** How long ⌃ is held before the panel shows. */
	readonly showAfterMs: number
	/** Whether the shortcut running now holds ⌃: only such a press holds the switcher open. */
	readonly held: () => boolean
	/** The tabs it goes through, most recent first, the one on screen among them (`recentTabs`'s input). */
	readonly cards: () => ReadonlyArray<TabId>
	readonly select: (id: TabId) => void
	readonly hasTab: (id: TabId) => boolean
	readonly overlay: () => Overlay | null
	/** Puts `next` in the overlay's place and sends the UI the state. */
	readonly setOverlay: (next: Overlay) => void
	readonly openOverlay: (next: Overlay) => void
	readonly closeOverlay: () => void
	/** The main window's keys again: ⌃` is Bark's only while the switcher is open. */
	readonly keysChanged: () => void
}

export const makeSwitcher = ({
	timer,
	showAfterMs,
	held,
	cards,
	select,
	hasTab,
	overlay,
	setOverlay,
	openOverlay,
	closeOverlay,
	keysChanged,
}: SwitcherOptions) => {
	/** The tabs it goes through, the card selected, and whether its panel shows yet. */
	let switcher: { tabs: ReadonlyArray<TabId>; index: number; shown: boolean } | null = null

	const overlayOf = (open: NonNullable<typeof switcher>) =>
		Overlay.cases.TabSwitcher.make({ tabs: [...open.tabs], index: open.index })

	const show = () => {
		if (switcher === null) return
		switcher = { ...switcher, shown: true }
		openOverlay(overlayOf(switcher))
	}

	const point = (index: number) => {
		if (switcher === null || index < 0 || index >= switcher.tabs.length) return
		switcher = { ...switcher, index }
		if (switcher.shown && Overlay.guards.TabSwitcher(overlay())) setOverlay(overlayOf(switcher))
	}

	return {
		isOpen: () => switcher !== null,
		/** Forgets the switcher without going anywhere: another overlay or profile took its place. */
		drop: () => {
			switcher = null
			timer.cancel()
			keysChanged()
		},
		/**
		 * ⌃⇥ (`by` 1) or ⌃⇧⇥ (-1): opens the switcher on the next card, or moves it on. Only keys with ⌃ hold
		 * it open (the window says when ⌃ is let go); the menu, the palette or keys without ⌃ go to the card
		 * at once.
		 */
		step: (by: number) => {
			if (switcher !== null) return point(stepCard(switcher.index, by, switcher.tabs.length))
			const tabs = cards()
			if (tabs.length < 2) return
			const index = stepCard(0, by, tabs.length)
			const target = tabs[index]
			if (!held()) return target === undefined ? undefined : select(target)
			switcher = { tabs, index, shown: false }
			keysChanged()
			timer.restart(showAfterMs, Effect.sync(show))
		},
		point,
		/** Lets go of the switcher: on the card selected with `go` (⌃ released), where it began without (Escape). */
		end: (go: boolean) => {
			if (switcher === null) return
			const target = switcher.tabs[switcher.index]
			switcher = null
			timer.cancel()
			keysChanged()
			if (Overlay.guards.TabSwitcher(overlay())) closeOverlay()
			if (go && target !== undefined && hasTab(target)) select(target)
		},
	}
}
