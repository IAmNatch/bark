/**
 * What the import sheets share (`ArcImport.ts`, `ChromiumImport.ts`, `Onboarding.ts`): the shell commands,
 * shared colour constants, monogram initial extraction and the Enter/Escape document key subscription.
 */
import { type ArcSelection, type ChromiumSelection, ShellCommand } from "@bark/protocol"
import { HtmlSubscription } from "@effect/ui/html"
import { send } from "./SendShellCommand.ts"

export const importFromArc = (selection: ArcSelection) =>
	send(ShellCommand.cases.ImportFromArc.make({ selection }))

export const importFromChromium = (selection: ChromiumSelection) =>
	send(ShellCommand.cases.ImportFromChromium.make({ selection }))

/** What reads on a card's coloured swatch, unless its colours are light enough to need dark. */
export const LIGHT_INK = "#ffffff"

/** Bark's cedar and amber (`cedar` and `amber` in `themePaint`), which colour the Favorites' card. */
export const COVER = ["#c2542d", "#f2a541"] as const

/** What stands in for a missing favicon or emoji: the first letter or digit of the name. */
export const initialOf = (text: string) => /[\p{L}\p{N}]/u.exec(text)?.[0]?.toUpperCase()

/**
 * Escape closes the sheet and Enter presses its cedar button, heard on the document while it is open. An
 * Enter a focused button cancelled was that button's, so it presses nothing else.
 */
export const sheetKeys = <Escape, Enter>(pressedEscape: Escape, pressedEnter: Enter) =>
	HtmlSubscription.onDocument(
		"keydown",
		({ key, defaultPrevented, repeat }) => {
			if (key === "Escape") return pressedEscape
			return key === "Enter" && !defaultPrevented && !repeat ? pressedEnter : undefined
		},
		{ preventDefault: true },
	)
