/**
 * The parts the Settings sheet is made of, and the states each can be in: the sheet's vocabulary for the
 * native host (`part.ts`). Other sheets that look like Settings (Feedback, the mod editor) borrow these
 * parts. `rune/Settings.ts` and `rune/SettingsPages.ts` style each by name, and `part.test.ts` fails on a
 * part no component writes.
 */
import { declarePart } from "../part.ts"

export const SETTINGS_PARTS = [
	"settings-about",
	"settings-about-mark",
	"settings-about-name",
	"settings-about-text",
	"settings-app-icon",
	"settings-app-icon-check",
	"settings-app-icon-hero",
	"settings-app-icon-name",
	"settings-app-icon-picture",
	"settings-app-icons",
	"settings-button",
	"settings-card",
	"settings-confirm",
	"settings-content",
	"settings-empty",
	"settings-group",
	"settings-group-foot",
	"settings-group-title",
	"settings-icon-button",
	"settings-intro",
	"settings-measure",
	"settings-nav",
	"settings-nav-head",
	"settings-nav-indicator",
	"settings-nav-mark",
	"settings-nav-profile",
	"settings-nav-profile-icon",
	"settings-panel",
	"settings-panel-head",
	"settings-panel-title",
	"settings-popular",
	"settings-popular-grid",
	"settings-profile-icon",
	"settings-profile-name",
	"settings-range",
	"settings-range-value",
	"settings-row",
	"settings-row-control",
	"settings-row-detail",
	"settings-row-label",
	"settings-row-text",
	"settings-section",
	"settings-section-name",
	"settings-sections",
	"settings-segment",
	"settings-segmented",
	"settings-select",
	"settings-status",
	"settings-store",
	"settings-store-detail",
	"settings-store-field",
	"settings-store-head",
	"settings-store-note",
	"settings-store-text",
	"settings-store-title",
	"settings-switch",
	"settings-switch-knob",
	"settings-theme",
	"settings-theme-delete",
	"settings-theme-name",
	"settings-theme-pick",
	"settings-theme-swatch",
	"settings-themes",
	"settings-tile",
	"settings-title",
	"settings-window",
	"settings-window-address",
	"settings-window-page",
	"settings-window-tabs",
] as const

export type SettingsPart = (typeof SETTINGS_PARTS)[number]

/** A note's tone: what went wrong, what is ready, what is done. */
type Tone = "tone-error" | "tone-ready" | "tone-done"

/** The states each part can be in. A part that is not here has none. */
interface SettingsStates {
	readonly "settings-row":
		| "active"
		// A mod's row: its tile is larger, and it wraps sooner.
		| "extension-row"
		// The search engine template's row: its field under its label.
		| "search-template"
		// The chosen app icon's row, as tall as the icon.
		| "icon-chosen"
	readonly "settings-button": "primary" | "quiet" | "danger" | "destructive"
	readonly "settings-section": "selected"
	readonly "settings-segment": "selected"
	readonly "settings-theme": "selected"
	readonly "settings-app-icon": "selected"
	// `letter`: a mod's tile, its first letter in place of a glyph.
	readonly "settings-tile": "letter" | "large"
	// `previews`: the layout picker, each choice a picture over its name.
	readonly "settings-segmented": "previews"
	// `clear-foot`: Privacy's foot, what it will clear and the buttons that clear it.
	readonly "settings-group-foot": "clear-foot"
	// `note`: a detail that is a mod's note, in the note's type and tone.
	readonly "settings-row-detail": "note" | Tone
	readonly "settings-store-note": Tone
	readonly "settings-switch": "on"
}

export type SettingsState<P extends SettingsPart> = P extends keyof SettingsStates ? SettingsStates[P] : never

/** The named values a part has: a tile's colour, the address bar's place a window preview shows. */
interface SettingsValues {
	readonly "settings-tile": { readonly tint: string }
	readonly "settings-window": { readonly layout: string }
}

/** The attributes that make an element the Settings part `name`, in `states`. */
export const settingsPart = <P extends SettingsPart>(
	name: P,
	states?: Partial<Record<SettingsState<P>, boolean>>,
	...values: P extends keyof SettingsValues ? [SettingsValues[P]] : []
) => declarePart(name, states, values[0])

/** What a style gives each Settings part it has a look for, by part. */
export type SettingsRecipes<Look> = { readonly [P in SettingsPart]?: Look }

const KNOWN: ReadonlySet<string> = new Set(SETTINGS_PARTS)
/** Whether `name` is a Settings part, as the part a node declares is any surface's. */
export const isSettingsPart = (name: string | undefined): name is SettingsPart =>
	name !== undefined && KNOWN.has(name)
