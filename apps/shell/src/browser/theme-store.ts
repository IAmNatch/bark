/**
 * The themes (`themes.ts`): the saved ones and which one shows, which is the profile on screen's. They are
 * in a cell, so a change sends the UI the state, and `themes.json` is written once they rest. The Private
 * profile always wears the Private theme, which is never kept. Arc's themes are imported from its own files
 * on this computer, or from a `StorableSidebar.json` the user picks.
 */
import type { ThemeId } from "@bark/protocol"
import { Effect, Option } from "effect"
import { arcThemes } from "../arc-themes.ts"
import { savedThemes } from "../saved.ts"
import type { Timer } from "../timers.ts"
import { addThemes, normalize, type SavedThemes } from "../themes.ts"
import type { Cell } from "./cell.ts"

/** Dragging on the theme editor edits the theme many times a second; it is written once it rests. */
const THEME_SAVE_DELAY_MS = 300

export interface ThemeStoreOptions {
	readonly cell: <A>(initial: A) => Cell<A>
	/** Writes `themes.json` once the themes rest. */
	readonly timer: Timer
	readonly initial: SavedThemes
	/** Writes `themes.json`, saying whether it was written. */
	readonly save: (text: string) => Effect.Effect<boolean>
	/** Reads a file, none when it is missing. */
	readonly read: (file: string) => Effect.Effect<string | undefined>
	/** Whether the profile on screen is the Private one, whose theme is never kept. */
	readonly wearsPrivate: () => boolean
	/** The profile on screen wears `id` from now on. */
	readonly wear: (id: ThemeId) => void
	/** Arc's `StorableSidebar.json` on this computer, when Arc is here. */
	readonly arcSidebar: Effect.Effect<Option.Option<string>>
	/** The `StorableSidebar.json` the user picks, copied from a Mac that has Arc; none when they cancel. */
	readonly pickArcSidebar: Effect.Effect<string | undefined>
	/** Tells the user something, and waits for them to have read it. */
	readonly notify: (message: string, detail: string) => Effect.Effect<unknown>
	/** Opens the theme editor, unless it is open. */
	readonly openEditor: () => void
}

export const makeThemeStore = ({
	cell,
	timer,
	initial,
	save,
	read,
	wearsPrivate,
	wear,
	arcSidebar,
	pickArcSidebar,
	notify,
	openEditor,
}: ThemeStoreOptions) => {
	const themes = cell(initial)

	/** Writes the themes once they rest. */
	const saveSoon = () =>
		timer.restart(
			THEME_SAVE_DELAY_MS,
			Effect.suspend(() => save(savedThemes.write(themes.get()))),
		)

	/**
	 * The themes changed. What the window shows is the active profile's theme, so a preset's edited copy, or
	 * the default after its theme was deleted, is the profile's theme from now on.
	 */
	const change = (next: SavedThemes) => {
		// The Private profile always wears the Private theme.
		if (wearsPrivate()) return
		themes.set(next)
		saveSoon()
		wear(next.themeId)
	}

	/** Arc's themes in the file, or none when it is missing or is not Arc's sidebar. */
	const arcThemesIn = (file: string) =>
		read(file).pipe(Effect.map((text) => (text === undefined ? Option.none() : arcThemes(text))))

	return {
		current: themes.get,
		change,
		/**
		 * Shows `id`, the theme of the profile now on screen; `keep` writes which one shows, which the
		 * Private profile's never is.
		 */
		show: (id: ThemeId, keep: boolean) => {
			themes.update((saved) => normalize({ ...saved, themeId: id }))
			if (keep) saveSoon()
		},
		/** Adds themes (an import's), without changing which one shows. */
		add: (added: Parameters<typeof addThemes>[1]) => {
			themes.update((saved) => addThemes(saved, added))
			saveSoon()
		},
		/** Puts the themes sync brought in place of these, as they are; sync writes them itself. */
		replace: themes.set,
		arcThemesIn,
		/**
		 * Imports the themes of Arc's spaces from Arc's own files on this computer. Without Arc here, the user
		 * can pick a `StorableSidebar.json` copied from another one. Importing again replaces those themes.
		 */
		importArc: Effect.gen(function* () {
			const installed = yield* arcSidebar
			let found = Option.isSome(installed) ? yield* arcThemesIn(installed.value) : Option.none()
			if (Option.isNone(found)) {
				const file = yield* pickArcSidebar
				if (file === undefined) return
				found = yield* arcThemesIn(file)
				if (Option.isNone(found)) {
					return yield* notify(
						"That isn't Arc's sidebar file",
						"Choose Arc's StorableSidebar.json, from the folder Arc keeps its files in.",
					)
				}
			}
			if (found.value.length === 0) {
				return yield* notify("No themes to import", "None of your Arc spaces has a theme.")
			}
			openEditor()
			change(addThemes(themes.get(), found.value))
		}).pipe(Effect.asVoid, Effect.withSpan("Browser.importArcThemes")),
	}
}
