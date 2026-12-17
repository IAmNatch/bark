/**
 * The parts of the command palette and of the sheets that borrow its box and rows (the Archive, the
 * shortcuts sheet, Settings, Feedback), with the states each can be in: their vocabulary for the native
 * host (`part.ts`). `rune/Panels.ts` and `rune/Sheets.ts` style each by name, and `contract-rune.ts` fails
 * on a part no component writes or nothing reads.
 */
import { nativeAttributes } from "./native-contract.ts"
import { declarePart } from "./part.ts"

export const PALETTE_PARTS = [
	"archive-after",
	"archive-after-choice",
	"archive-after-choices",
	"archive-after-label",
	"archive-empty",
	"archive-forget",
	"palette",
	"palette-backdrop",
	"palette-completion",
	"palette-detail",
	"palette-field",
	"palette-heading",
	"palette-hint",
	"palette-input",
	"palette-keys",
	"palette-layer",
	"palette-rest",
	"palette-results",
	"palette-row",
	"palette-scope-hint",
	"palette-scope-pill",
	"palette-title",
	"palette-typed",
	"sheet-close",
	"shortcuts-section",
] as const

export type PalettePart = (typeof PALETTE_PARTS)[number]

/** The states each part can be in. A part that is not here has none. */
interface PaletteStates {
	// `open` while it shows, `leaving` while it goes.
	readonly "palette-layer": "open" | "leaving"
	// `archive-row`: a tab in the Archive, with its time and its forget button. `shortcuts-row`: an action
	// and its keys.
	readonly "palette-row": "highlighted" | "archive-row" | "shortcuts-row"
	// `shortcuts-results`: the shortcuts sheet's sections, which scroll under its limit.
	readonly "palette-results": "shortcuts-results"
	readonly "archive-after-choice": "selected"
}

export type PaletteState<P extends PalettePart> = P extends keyof PaletteStates ? PaletteStates[P] : never

/** Which sheet a palette box is: the palette itself, or a sheet that borrows its box. */
export type PaletteSheet = "command" | "archive" | "shortcuts" | "settings" | "feedback"

interface PaletteValues {
	readonly palette: { readonly sheet: PaletteSheet }
}

/**
 * The attributes that make an element the palette part `name`, in `states`, with what the native host
 * needs to move it: the box and its scrim open and close as surfaces, and a layer leaving is faded as one
 * picture.
 */
export const palettePart = <P extends PalettePart>(
	name: P,
	states?: Partial<Record<PaletteState<P>, boolean>>,
	...values: P extends keyof PaletteValues ? [PaletteValues[P]] : []
) => {
	const value = values[0]
	const sheet = value !== undefined && "sheet" in value ? value.sheet : undefined
	const leaving = states !== undefined && "leaving" in states && states.leaving === true
	return {
		...declarePart(name, states, value),
		...nativeAttributes({
			surfaceMotion:
				name === "palette"
					? sheet === "settings"
						? "sheet"
						: "palette"
					: name === "palette-backdrop"
						? "scrim"
						: undefined,
			pictureExit: name === "palette-layer" && leaving ? true : undefined,
		}),
	}
}

/** What a style gives each palette part it has a look for, by part. */
export type PaletteRecipes<Look> = { readonly [P in PalettePart]?: Look }

const KNOWN: ReadonlySet<string> = new Set(PALETTE_PARTS)
/** Whether `name` is a palette part. */
export const isPalettePart = (name: string | undefined): name is PalettePart =>
	name !== undefined && KNOWN.has(name)

/** The sheet a palette box declares (`data-sheet`). */
export const sheetOf = (attrs: ReadonlyMap<string, string>): PaletteSheet | undefined => {
	const sheet = attrs.get("data-sheet")
	return sheet === "command" ||
		sheet === "archive" ||
		sheet === "shortcuts" ||
		sheet === "settings" ||
		sheet === "feedback"
		? sheet
		: undefined
}
