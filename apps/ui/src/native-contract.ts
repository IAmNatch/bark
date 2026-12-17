/**
 * The class names the native host (`apps/ui/native/rune`) reads to lay out, hit test, drag, animate and
 * virtualize parts: the contract between the shell's components that write them, the Rune projection
 * (`Host.ts`, `Styles.ts`) and Rust, in one place.
 *
 * Rust reads them from `native/rune/src/contract.rs`, which `rune/native-contract-rust.ts` writes
 * (`bun run contract:rune`) with the overlays' exit timings, and `bun run typecheck` checks is current (`scripts/contract-rune.ts --check`).
 * A class Rust checks that is not here does not compile there, one renamed here is a compile error in the
 * components that write it, and one no component writes any more fails the test.
 */
/** Every class the native host reads, by a name for TS. */
export const NativeClass = {
	address: "address",
	addressButton: "address-button",
	app: "app",
	appMenu: "app-menu",
	arcScrim: "arc-scrim",
	arcSheet: "arc-sheet",
	barkMenu: "bark-menu",
	barkMenuBackdrop: "bark-menu-backdrop",
	barkMenuLayer: "bark-menu-layer",
	barkMenuRow: "bark-menu-row",
	bucket: "bucket",
	close: "close",
	content: "content",
	copied: "copied",
	dark: "dark",
	dlCard: "dl-card",
	dlOutside: "dl-outside",
	dragging: "dragging",
	edgeWindow: "edge-window",
	empty: "empty",
	emptyStart: "empty-start",
	favicon: "favicon",
	favoriteSelect: "favorite-select",
	favoritesZone: "favorites-zone",
	findBar: "find-bar",
	focused: "focused",
	folderPreview: "folder-preview",
	iconPicker: "icon-picker",
	inPicks: "in-picks",
	intro: "intro",
	introLayer: "intro-layer",
	kept: "kept",
	leaving: "leaving",
	littleArc: "little-arc",
	littleArcPage: "little-arc-page",
	littleArcSaid: "little-arc-said",
	littleArcToast: "little-arc-toast",
	mediaPlayer: "media-player",
	mediaText: "media-text",
	minimize: "minimize",
	modWindow: "mod-window",
	newButton: "new-button",
	newMenu: "new-menu",
	newMenuLayer: "new-menu-layer",
	newMenuRow: "new-menu-row",
	ob: "ob",
	obBar: "ob-bar",
	obButton: "ob-button",
	obDots: "ob-dots",
	obLayer: "ob-layer",
	obPart: "ob-part",
	obPartUsage: "ob-part-usage",
	obStep: "ob-step",
	obSwatch: "ob-swatch",
	obWindow: "ob-window",
	overlay: "overlay",
	pageWakingSnapshot: "page-waking-snapshot",
	palette: "palette",
	paletteBackdrop: "palette-backdrop",
	paletteLayer: "palette-layer",
	peekCard: "peek-card",
	peekScrim: "peek-scrim",
	pinnedFolderBody: "pinned-folder-body",
	pinnedFolderName: "pinned-folder-name",
	primary: "primary",
	profileHeader: "profile-header",
	profileHeaderName: "profile-header-name",
	profileTrack: "profile-track",
	profileViewport: "profile-viewport",
	replace: "replace",
	settings: "settings",
	settingsSwitch: "settings-switch",
	settingsSwitchKnob: "settings-switch-knob",
	settingsThemeSwatch: "settings-theme-swatch",
	settled: "settled",
	sidebar: "sidebar",
	sidebarEdge: "sidebar-edge",
	siteBackdrop: "site-backdrop",
	sitePopover: "site-popover",
	spark: "spark",
	splitDivider: "split-divider",
	splitDropPreview: "split-drop-preview",
	splitPane: "split-pane",
	splitPanes: "split-panes",
	splitPart: "split-part",
	tab: "tab",
	tabGroupHeader: "tab-group-header",
	tabScroll: "tab-scroll",
	tabSelect: "tab-select",
	tabTitle: "tab-title",
	teDial: "te-dial",
	teOutside: "te-outside",
	tePad: "te-pad",
	tePageBlank: "te-page-blank",
	tePopover: "te-popover",
	teSwatch: "te-swatch",
	topBar: "top-bar",
	unifiedBar: "unified-bar",
	windowButton: "window-button",
	windowButtons: "window-buttons",
} as const
export type NativeClass = (typeof NativeClass)[keyof typeof NativeClass]

/**
 * What a component tells the native host about one of its parts beyond its class: the projection
 * (`Host.ts`) hands each over as the attribute of the same name, so the part that owns a behaviour says so
 * rather than the projection guessing it from classes.
 */
export interface NativeAttributes {
	/** The number a row of a list draws before itself (a mod's feed of several rows). */
	readonly marker?: string
	readonly "margin-top"?: string
	/** A share of the room along its parent's axis, as flex's `grow`: a split's pane, by its size. */
	readonly grow?: string
	/** Its elevation (`Styles.ts`'s `Elevation`): each pane of a split floats on the theme by itself. */
	readonly shadow?: string
	/** A split divider that moves up and down, across a stacked split. */
	readonly splitAxis?: "y"
	/** The letter drawn in a favicon's place while its picture cannot be had. */
	readonly monogram?: string
	/** How far round its ring a progress button is, from 0 to 1. */
	readonly arc?: string
	/** A list long enough to lay out only the rows in view (`virtual_rows` in `main.rs`). */
	readonly virtual?: true
	/** It starts a drag of the part it is in, when that part is dragged (`dragSource`). */
	readonly dragHandle?: true
	/** It resizes the panes on either side of it, which its parent holds (`panes`). */
	readonly divider?: true
}

/** The prefix a declared attribute (`NativeAttributes`) carries in the component's DOM. */
export const DECLARED = "data-rune-"

/** The DOM attributes that declare `attributes` to the native host, for a component's `.attrs`. */
export const nativeAttributes = (attributes: NativeAttributes) => {
	const out: Record<string, string> = {}
	for (const [name, value] of Object.entries(attributes))
		if (value !== undefined) out[DECLARED + name] = value === true ? "1" : value
	return out
}

/** A part that starts the drag of the row it is in (`NativeAttributes.dragHandle`). */
export const DRAG_HANDLE = nativeAttributes({ dragHandle: true })

/**
 * How far round the bucket's ring a download has got (`NativeAttributes.arc`), from `data-progress`, which is
 * the node's own and so not the cached style's to read.
 */
export const bucketRing = (progress: string | undefined) => String(Number(progress ?? 25) / 100)
