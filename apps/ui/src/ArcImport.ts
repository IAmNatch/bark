/**
 * The sheet that brings Arc over: its Favorites, the pinned tabs of the spaces the user picks, its
 * sign-ins (cookies) and its extensions. It is drawn in the overlay's view, over the page (`apps/shell/src/browser.ts`), while
 * `BrowserState.overlay` is `ArcImport`, and `BrowserState.arcImport` says how far the import is. The
 * shell reads Arc and does the importing, so the sheet only keeps what was left unticked.
 *
 * The glow behind its heading is made of the colours of the spaces that are coming along, so unticking a
 * space takes its colour out of the sheet.
 *
 * Closed, it sinks away before it goes, as the other overlays do (`SiteControls.ts`): it keeps drawing
 * what it last showed, with `leaving` on its layer, and then tells the shell the overlay's view can go.
 */
import {
	ArcImport as ArcImportStage,
	type ArcItem,
	type ArcLibrary,
	type ArcSelection,
	type ArcSpace,
	arcSpaceHasTabs,
	BrowserState,
	hasOverlay,
	ShellCommand,
} from "@bark/protocol"
import { Component, Subscription, UiSchema } from "@effect/ui"
import { Legacy as UI } from "@mapletechlabs/tessera/ui"
import { Layer, Schema, Stream } from "effect"
import {
	broughtOf,
	doneTitleOf,
	importLabelOf,
	installableOf,
	isEmpty,
	isNothing,
	numeral,
	plural,
	selectionOf,
	signInsOf,
	skippedLineOf,
	STEP_LINES,
} from "./arc-library.ts"
import { COVER, importFromArc, initialOf, LIGHT_INK, sheetKeys } from "./import-sheet.ts"
import { closeOverlay, finishExit, SHEET_EXIT_MS, WaitForExit, waitForExit } from "./overlay-exit.ts"
import { send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { ImportSheetOverlay } from "./tessera/imports.ts"

const ArcImportMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	ClickedFavorites: {},
	ClickedSpace: { id: Schema.String },
	ClickedArchive: {},
	ClickedSignIns: {},
	ClickedExtensions: {},
	ClickedExtension: { id: Schema.String },
	ClickedHide: {},
	ClickedImport: {},
	ClickedNotNow: {},
	ClickedTryAgain: {},
	ClickedClose: {},
	ClickedDone: {},
	PressedEnterOnQuietButton: {},
	PressedEnter: {},
	PressedEscape: {},
	PressedOutside: {},
	CompletedWaitForExit: {},
})

const ArcImportModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** What the sheet showed when it closed, which it keeps showing while it animates away. */
	leaving: Schema.NullOr(BrowserState),
	/** Everything comes along unless it is unticked, so the sheet keeps what was: whether the Favorites were, */
	leftFavorites: Schema.Boolean,
	/** the ids of the spaces that were, whether the Archive was, */
	leftSpaces: Schema.Array(Schema.String),
	leftArchive: Schema.Boolean,
	/** whether the sign-ins were, and the ids of the extensions that were. */
	leftCookies: Schema.Boolean,
	leftExtensions: Schema.Array(Schema.String),
	/** Import was pressed and the shell has not said it started yet. */
	importing: Schema.Boolean,
	focusRev: Schema.Int,
})
type ArcImportModel = typeof ArcImportModel.Type

const ArcImportDef = UI.core({
	name: "ArcImport",
	model: ArcImportModel,
	message: ArcImportMessage,
})

const isOpen = (browser: BrowserState | null): browser is BrowserState => hasOverlay(browser, "ArcImport")

/** How far the import is. The shell opens the sheet as it starts reading Arc, so no word yet is that. */
const stageOf = (browser: BrowserState): ArcImportStage =>
	browser.arcImport ?? ArcImportStage.cases.Scanning.make({})

const libraryOf = (browser: BrowserState | null): ArcLibrary | null =>
	browser?.arcImport?._tag === "Ready" ? browser.arcImport.library : null

/** The folders a space's pinned tabs sit in, nested ones included. */
const folderCountOf = (space: ArcSpace) => {
	const ids = new Set<string>()
	for (const item of space.pinned) for (const folder of item.folders) ids.add(folder.id)
	return ids.size
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i
/** Bark's own cedar and amber, which fill in wherever Arc gives no colour. */
const BARK_COLORS = ["#c2542d", "#f2a541", "#e9895f", "#f6c98a"]
const DARK_INK = "#2c1a11"

/** How light a `#rrggbb` reads, from 0 to 1. */
const lightnessOf = (hex: string) => {
	const channel = (at: number) => Number.parseInt(hex.slice(at, at + 2), 16) / 255
	return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

const hashOf = (text: string) =>
	Array.from(text).reduce((hash, char) => (hash * 31 + (char.codePointAt(0) ?? 0)) % 360, 7)

interface SpaceColors {
	/** The gradient's two ends. */
	readonly from: string
	readonly to: string
	/** What reads on that gradient: the monogram and the tick. */
	readonly ink: string
}

/**
 * The space's own theme, as Arc's space switcher shows it. A space Arc gives no colour for gets one
 * made from its name, so two unthemed spaces are still told apart.
 */
const colorsOf = (space: ArcSpace): SpaceColors => {
	const colors = space.colors.filter((color) => HEX_COLOR.test(color))
	const from = colors[0]
	if (from === undefined) {
		const hue = hashOf(space.title)
		return { from: `hsl(${hue} 58% 56%)`, to: `hsl(${(hue + 42) % 360} 68% 66%)`, ink: LIGHT_INK }
	}
	const to = colors.at(-1) ?? from
	return { from, to, ink: (lightnessOf(from) + lightnessOf(to)) / 2 > 0.62 ? DARK_INK : LIGHT_INK }
}

/** The four colours of the glow: those of the spaces coming along, then Bark's own. */
const glowOf = (model: ArcImportModel, library: ArcLibrary | null) => {
	const chosen =
		library === null
			? []
			: library.spaces
					.filter(
						(space) =>
							arcSpaceHasTabs(space, !model.leftFavorites) &&
							!model.leftSpaces.includes(space.id),
					)
					.flatMap((space) => space.colors.filter((color) => HEX_COLOR.test(color)).slice(0, 2))
	return [...new Set(chosen), ...BARK_COLORS].slice(0, 4)
}

const SIGN_IN_COLORS = ["#2f8f7b", "#8fd0a2"] as const
const ARCHIVE_COLORS = ["#8a6d4b", "#d2b48c"] as const
const EXTENSION_COLORS = ["#5867d8", "#a48df0"] as const

const FAVORITE_TILES = 12
const SPACE_TILES = 5

const hostOf = (url: string) => /^[a-z][a-z0-9+.-]*:\/\/(?:www\.)?([^/:?#]+)/i.exec(url)?.[1] ?? ""

const tilesOf = (items: ReadonlyArray<ArcItem>, limit: number) => {
	const shown = items.length > limit ? items.slice(0, limit - 1) : items
	return {
		items: shown.map((item) => ({
			id: item.id,
			initial: initialOf(item.title) ?? initialOf(hostOf(item.url)) ?? "·",
			favicon: item.favicon,
		})),
		more: items.length - shown.length,
	}
}

const changedBrowserState = ArcImportDef.update("ChangedBrowserState", ($, { state }) => {
	const before = $.model.browser
	if (!isOpen(state)) {
		return isOpen(before)
			? $.evolve({ browser: state, leaving: before }).run(
					waitForExit(SHEET_EXIT_MS, ArcImportMessage.CompletedWaitForExit()),
				)
			: $.evolve({ browser: state })
	}
	// Opened, or opened again mid-exit, which turns the exit around: everything is ticked again.
	if (!isOpen(before)) {
		return $.evolve({
			browser: state,
			leaving: null,
			leftFavorites: false,
			leftSpaces: [],
			leftArchive: false,
			leftCookies: false,
			leftExtensions: [],
			importing: false,
			focusRev: $.model.focusRev + 1,
		})
	}
	const stage = stageOf(state)
	const shown = stageOf(before)
	if (stage._tag === shown._tag) {
		// The Keychain's note goes with the cookies' step, and the sheet closes up over it rather than jumping.
		return stage._tag === "Importing" && shown._tag === "Importing" && stage.step !== shown.step
			? $.evolve({ browser: state }).viewTransition(["arc"])
			: $.evolve({ browser: state })
	}
	// The sheet grows or shrinks to what it shows next rather than jumping (the `arc` view transition).
	return $.evolve({ browser: state, importing: false, focusRev: $.model.focusRev + 1 }).viewTransition([
		"arc",
	])
})

/** What Import would send now, or `null` while there is nothing to send or it was sent already. */
const pendingSelectionOf = (model: ArcImportModel): ArcSelection | null => {
	const library = libraryOf(model.browser)
	if (library === null || model.importing) return null
	const selection = selectionOf(model, library)
	return isNothing(selection, library) ? null : selection
}

const viewProps = (model: ArcImportModel) => {
	const leaving = !isOpen(model.browser)
	const browser = leaving ? model.leaving : model.browser
	if (!isOpen(browser)) {
		return {
			open: false,
			leaving: false,
			stage: "Scanning",
			importing: false,
			titleId: "arc-title",
			glow: BARK_COLORS,
			focusRev: model.focusRev,
			header: null,
			body: { _tag: "None" as const },
			footer: null,
		}
	}
	const stage = stageOf(browser)
	const base = {
		open: true,
		leaving,
		stage: stage._tag,
		importing: model.importing,
		titleId: "arc-title",
		glow: glowOf(model, libraryOf(browser)),
		focusRev: model.focusRev,
	}
	return ArcImportStage.match(stage, {
		Scanning: () => ({
			...base,
			header: {
				doneEmblem: false,
				title: "Looking through Arc…",
				detail: "Finding your Favorites, pinned tabs, sign-ins and extensions.",
				summary: null,
				skipped: null,
				reason: null,
				problems: [],
			},
			body: { _tag: "Skeleton" as const, tallFirst: true },
			footer: {
				note: "",
				quiet: { label: "Not Now", action: "notNow" },
				primary: null,
			},
		}),
		Ready: ({ library }) => {
			const selection = selectionOf(model, library)
			const nothing = isEmpty(library)
			const signIns = signInsOf(library)
			const items: Array<
				| { readonly _tag: "Label"; readonly text: string }
				| {
						readonly _tag: "Card"
						readonly card: {
							readonly id: string
							readonly extraClass: string
							readonly titleAttr: string | null
							readonly pressed: boolean
							readonly disabled: boolean
							readonly tint: ReadonlyArray<string>
							readonly swatchGlyph: string | null
							readonly swatchText: string | null
							readonly swatchMonogram: boolean
							readonly title: string
							readonly meta: string
							readonly tiles: ReturnType<typeof tilesOf> | null
							readonly tilesBeforeTick: boolean
							readonly privacy: string | null
						}
				  }
				| {
						readonly _tag: "Extensions"
						readonly tint: ReadonlyArray<string>
						readonly pressed: "true" | "false" | "mixed" | null
						readonly disabled: boolean
						readonly meta: string
						readonly chips: ReadonlyArray<{
							readonly id: string
							readonly name: string
							readonly initial: string
							readonly icon: string | null
							readonly installed: boolean
							readonly on: boolean
						}>
				  }
			> = []
			if (library.favorites.length > 0) {
				items.push({
					_tag: "Card",
					card: {
						id: "favorites",
						extraClass: "arc-favorites",
						titleAttr: null,
						pressed: !model.leftFavorites,
						disabled: false,
						tint: COVER,
						swatchGlyph: "star",
						swatchText: null,
						swatchMonogram: false,
						title: "Favorites",
						meta: plural(library.favorites.length, "tab", "tabs"),
						tiles: tilesOf(library.favorites, FAVORITE_TILES),
						tilesBeforeTick: false,
						privacy: null,
					},
				})
			}
			if (library.spaces.length > 0) {
				items.push({ _tag: "Label", text: "Spaces" })
				for (const space of library.spaces) {
					const empty = !arcSpaceHasTabs(space, !model.leftFavorites)
					const favorites = model.leftFavorites ? 0 : (space.favoriteIds?.length ?? 0)
					const colors = colorsOf(space)
					const folders = folderCountOf(space)
					const paper = colors.ink === DARK_INK ? "white" : "black"
					const meta = empty
						? "No tabs"
						: [
								space.pinned.length > 0
									? plural(space.pinned.length, "pinned tab", "pinned tabs")
									: "",
								folders > 0 ? plural(folders, "folder", "folders") : "",
								space.today.length > 0
									? plural(space.today.length, "Today tab", "Today tabs")
									: "",
								favorites > 0 ? plural(favorites, "favorite", "favorites") : "",
							]
								.filter((part) => part !== "")
								.join(" · ")
					items.push({
						_tag: "Card",
						card: {
							id: `space:${space.id}`,
							extraClass: "arc-space",
							titleAttr: space.title,
							pressed: !empty && !model.leftSpaces.includes(space.id),
							disabled: empty,
							tint: [colors.from, colors.to, colors.ink, paper],
							swatchGlyph: null,
							swatchText: space.icon ?? initialOf(space.title) ?? "·",
							swatchMonogram: space.icon === null,
							title: space.title,
							meta,
							tiles: tilesOf([...space.pinned, ...space.today], SPACE_TILES),
							tilesBeforeTick: true,
							privacy: null,
						},
					})
				}
			}
			if (library.archived > 0 || signIns !== null || library.extensions.length > 0) {
				items.push({ _tag: "Label", text: "Also from Arc" })
			}
			if (library.archived > 0) {
				items.push({
					_tag: "Card",
					card: {
						id: "archive",
						extraClass: "arc-archive",
						titleAttr: null,
						pressed: !model.leftArchive,
						disabled: false,
						tint: ARCHIVE_COLORS,
						swatchGlyph: "archive",
						swatchText: null,
						swatchMonogram: false,
						title: "Archive",
						meta: `${plural(library.archived, "archived tab", "archived tabs")}, to find again later`,
						tiles: null,
						tilesBeforeTick: false,
						privacy: null,
					},
				})
			}
			if (signIns !== null) {
				items.push({
					_tag: "Card",
					card: {
						id: "sign-ins",
						extraClass: "arc-signins",
						titleAttr: null,
						pressed: !model.leftCookies,
						disabled: false,
						tint: SIGN_IN_COLORS,
						swatchGlyph: "key",
						swatchText: null,
						swatchMonogram: false,
						title: "Sign-ins",
						meta: `Stay signed in to ${plural(signIns.sites, "site", "sites")}`,
						tiles: null,
						tilesBeforeTick: false,
						privacy: "Cookies are decrypted on this Mac and never leave it.",
					},
				})
			}
			if (library.extensions.length > 0) {
				const openExts = library.extensions.filter((extension) => !extension.installed)
				const chosen = openExts.filter((extension) => !model.leftExtensions.includes(extension.id))
				const installed = library.extensions.length - openExts.length
				const pressed: "true" | "false" | "mixed" =
					chosen.length === 0 ? "false" : chosen.length === openExts.length ? "true" : "mixed"
				const meta =
					openExts.length === 0
						? "All already in Bark"
						: pressed === "mixed"
							? `${chosen.length} of ${plural(openExts.length, "extension", "extensions")}${installed > 0 ? ` · ${installed} already in Bark` : ""}`
							: `${plural(openExts.length, "extension", "extensions")} from the Chrome Web Store`
				items.push({
					_tag: "Extensions",
					tint: EXTENSION_COLORS,
					pressed: openExts.length === 0 ? null : pressed,
					disabled: openExts.length === 0,
					meta,
					chips: library.extensions.map((extension) => ({
						id: extension.id,
						name: extension.name,
						initial: initialOf(extension.name) ?? "·",
						icon: extension.icon,
						installed: extension.installed,
						on: !extension.installed && !model.leftExtensions.includes(extension.id),
					})),
				})
			}
			return {
				...base,
				header: {
					doneEmblem: false,
					title: nothing ? "Arc has nothing to bring" : "Bring Arc with you",
					detail: nothing
						? "There is nothing in Arc that Bark doesn’t have already."
						: "Pick what comes along. Arc stays exactly as it is.",
					summary: null,
					skipped: null,
					reason: null,
					problems: [],
				},
				body: { _tag: "List" as const, ariaLabel: "What to bring over", items },
				footer: {
					note: "",
					quiet: { label: nothing ? "Close" : "Not Now", action: "notNow" },
					primary: nothing
						? null
						: {
								label: model.importing ? "Importing…" : importLabelOf(selection, library),
								disabled: isNothing(selection, library) || model.importing,
								action: "import",
							},
				},
			}
		},
		Importing: ({ step, finished, total }) => {
			const fraction = total > 0 ? Math.min(1, Math.max(0, finished / total)) : 0
			return {
				...base,
				header: {
					doneEmblem: false,
					title: "Moving you in…",
					detail: "Bringing everything over. This can take a little while.",
					summary: null,
					skipped: null,
					reason: null,
					problems: [],
				},
				body: {
					_tag: "Progress" as const,
					fraction: Math.max(fraction, 0.04),
					valueMin: "0",
					valueMax: String(total),
					valueNow: String(finished),
					stepLine: STEP_LINES[step],
					stepCount: total > 0 ? `${Math.min(finished + 1, total)} of ${total}` : null,
					showKeychain: step === "Cookies",
				},
				footer: {
					note: "Hide this if you like. The import keeps going.",
					quiet: { label: "Hide", action: "hide" },
					primary: null,
				},
			}
		},
		NotFound: () => ({
			...base,
			header: {
				doneEmblem: false,
				title: "Arc isn’t on this computer",
				detail: "Bark looked for Arc’s sidebar and didn’t find one. If you use Arc on another computer, open Bark there to bring it over.",
				summary: null,
				skipped: null,
				reason: null,
				problems: [],
			},
			body: { _tag: "None" as const },
			footer: {
				note: "",
				quiet: null,
				primary: { label: "Close", disabled: false, action: "close" },
			},
		}),
		Failed: ({ reason }) => ({
			...base,
			header: {
				doneEmblem: false,
				title: "Couldn’t read Arc’s sidebar",
				detail: "Nothing was brought over, and nothing changed in Arc.",
				summary: null,
				skipped: null,
				reason,
				problems: [],
			},
			body: { _tag: "None" as const },
			footer: {
				note: "",
				quiet: { label: "Close", action: "close" },
				primary: { label: "Try Again", disabled: false, action: "tryAgain" },
			},
		}),
		Done: (done) => {
			const parts = broughtOf(done)
			const brought = parts.length > 0
			const troubled = done.problems.length > 0
			const summary: Array<{ readonly bold: boolean; readonly text: string }> = brought
				? [
						{ bold: false, text: "Brought over " },
						...parts.flatMap((part, index) => [
							...(index === 0
								? []
								: [{ bold: false, text: index === parts.length - 1 ? " and " : ", " }]),
							{ bold: true, text: numeral(part.count) },
							{ bold: false, text: ` ${part.noun}` },
						]),
						{ bold: false, text: "." },
					]
				: [
						{
							bold: false,
							text: troubled
								? "Nothing was added to Bark."
								: "Everything you picked was already in Bark, so nothing was added.",
						},
					]
			return {
				...base,
				header: {
					doneEmblem: brought,
					title: doneTitleOf(done),
					detail: null,
					summary,
					skipped: skippedLineOf(done),
					reason: null,
					problems: done.problems,
				},
				body: { _tag: "None" as const },
				footer: {
					note: "",
					quiet: null,
					primary: { label: "Done", disabled: false, action: "done" },
				},
			}
		},
	})
}

const ArcImportNoDeps = ArcImportDef.make({
	init: () => ({
		browser: null,
		leaving: null,
		leftFavorites: false,
		leftSpaces: [],
		leftArchive: false,
		leftCookies: false,
		leftExtensions: [],
		importing: false,
		focusRev: 0,
	}),
	update: {
		ChangedBrowserState: changedBrowserState,
		ClickedFavorites: ($) => ($.model.importing ? $.model : $.evolve({ leftFavorites: (left) => !left })),
		ClickedSpace: ($, { id }) =>
			$.model.importing
				? $.model
				: $.evolve({
						leftSpaces: (left) =>
							left.includes(id) ? left.filter((each) => each !== id) : [...left, id],
					}),
		ClickedArchive: ($) => ($.model.importing ? $.model : $.evolve({ leftArchive: (left) => !left })),
		ClickedSignIns: ($) => ($.model.importing ? $.model : $.evolve({ leftCookies: (left) => !left })),
		ClickedExtensions: ($) => {
			const library = libraryOf($.model.browser)
			if (library === null || $.model.importing) return $.model
			const ids = installableOf(library).map((extension) => extension.id)
			// All of them ticked, the head unticks them all; with any unticked, it ticks them all.
			return $.evolve({
				leftExtensions: (left) => (ids.some((id) => left.includes(id)) ? [] : ids),
			})
		},
		ClickedExtension: ($, { id }) =>
			$.model.importing
				? $.model
				: $.evolve({
						leftExtensions: (left) =>
							left.includes(id) ? left.filter((each) => each !== id) : [...left, id],
					}),
		// The shell goes on importing with the sheet closed, and shows where it got to when it is opened again.
		ClickedHide: ($) => $.run(closeOverlay),
		ClickedImport: ($) => {
			const selection = pendingSelectionOf($.model)
			return selection === null ? $.model : $.evolve({ importing: true }).run(importFromArc(selection))
		},
		ClickedNotNow: ($) => $.run(closeOverlay),
		PressedEnterOnQuietButton: ($) => $.run(closeOverlay),
		ClickedTryAgain: ($) => $.run(send(ShellCommand.cases.OpenArcImport.make({}))),
		ClickedClose: ($) => $.run(closeOverlay),
		ClickedDone: ($) => $.run(closeOverlay),
		PressedEnter: ($) => {
			if (!isOpen($.model.browser)) return $.model
			const selection = pendingSelectionOf($.model)
			return ArcImportStage.match(stageOf($.model.browser), {
				Scanning: () => $.model,
				Ready: ({ library }) =>
					isEmpty(library)
						? $.run(closeOverlay)
						: selection === null
							? $.model
							: $.evolve({ importing: true }).run(importFromArc(selection)),
				Importing: () => $.model,
				NotFound: () => $.run(closeOverlay),
				Failed: () => $.run(send(ShellCommand.cases.OpenArcImport.make({}))),
				Done: () => $.run(closeOverlay),
			})
		},
		PressedEscape: ($) => $.run(closeOverlay),
		PressedOutside: ($) => {
			if (isOpen($.model.browser)) return $.run(closeOverlay)
			// A press while it animates away is meant for the page: the exit ends now, so the next one lands.
			return $.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit)
		},
		CompletedWaitForExit: ($) =>
			$.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit),
	},
	subscriptions: ({ model }) => [
		Subscription.make(
			"browserState",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.statesWhen(isOpen))).pipe(
				Stream.map((state) => ArcImportMessage.ChangedBrowserState({ state })),
			),
		),
		isOpen(model.browser) && sheetKeys(ArcImportMessage.PressedEscape(), ArcImportMessage.PressedEnter()),
	],
	view: (h, model) =>
		h
			.extension(ImportSheetOverlay, viewProps(model))
			.on("dismiss", () => ArcImportMessage.PressedOutside())
			.on("enterQuiet", () => ArcImportMessage.PressedEnterOnQuietButton())
			.on("toggleExtensions", () => ArcImportMessage.ClickedExtensions())
			.on("toggleExtension", ({ id }) => ArcImportMessage.ClickedExtension({ id }))
			.on("toggleCard", ({ id }) =>
				id === "favorites"
					? ArcImportMessage.ClickedFavorites()
					: id === "archive"
						? ArcImportMessage.ClickedArchive()
						: id === "sign-ins"
							? ArcImportMessage.ClickedSignIns()
							: ArcImportMessage.ClickedSpace({ id: id.slice("space:".length) }),
			)
			.on("action", ({ id }) =>
				id === "import"
					? ArcImportMessage.ClickedImport()
					: id === "hide"
						? ArcImportMessage.ClickedHide()
						: id === "notNow"
							? ArcImportMessage.ClickedNotNow()
							: id === "tryAgain"
								? ArcImportMessage.ClickedTryAgain()
								: id === "close"
									? ArcImportMessage.ClickedClose()
									: ArcImportMessage.ClickedDone(),
			),
})

export const ArcImport = ArcImportNoDeps.pipe(
	Component.provide(Layer.mergeAll(WaitForExit.layer, SendShellCommand.layer)),
)
