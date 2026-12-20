/**
 * A collapsed Pinned folder's preview, after Arc's: rest the pointer on the folder's header and a dark card
 * comes up beside the sidebar with every tab the folder holds, in its folders too, the one last shown
 * first, under a search field. It leaves the keyboard where it was, so a pointer resting on a folder never
 * takes the typing: the field has it once the pointer comes onto the card or presses the field. Type to
 * narrow them by title or address, the arrows and Enter or a click open one, and Escape, a press outside or
 * the pointer leaving both the header and the card closes it. `folder-preview.ts` has its measures.
 *
 * It is drawn in the overlay's view while `BrowserState.overlay` is `FolderPreview`. That view covers the
 * sidebar too, so the header is stood in for here (`.fp-anchor`), where it keeps the card open under the
 * pointer. The native overlay lets presses there through to the header itself (`hitTest`'s hole in
 * `rune/Document.ts`), so it is dragged, renamed and clicked as ever; where a host cannot, a click on the
 * stand-in opens the folder as the header's would. Closed, the card fades away, then tells the shell
 * (`FinishedOverlayExit`).
 */
import { BrowserState, hasOverlay, ShellCommand, type Tab, TabId } from "@bark/protocol"
import { Command, Component, Subscription, UiSchema } from "@effect/ui"
import { HtmlSubscription } from "@effect/ui/html"
import { Legacy as UI } from "@mapletechlabs/tessera/ui"
import { Effect, Layer, Match, Schema, Stream } from "effect"
import { previewRows } from "./folder-preview.ts"
import { closeOverlay, finishExit, FOLDER_PREVIEW_EXIT_MS, WaitForExit, waitForExit } from "./overlay-exit.ts"
import { send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { firstGlyph, titleOf } from "./tabs.ts"
import { FolderPreviewOverlay } from "./tessera/overlays.ts"

/** The keys the card takes from its search field: the arrows move the light, Enter opens, Escape closes. */
const PreviewKey = Schema.Literals(["ArrowDown", "ArrowUp", "Enter", "Escape"])
const isPreviewKey = Schema.is(PreviewKey)

const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })

const FolderPreviewMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	EnteredPreview: {},
	EnteredCard: {},
	PressedQuery: {},
	LeftPreview: {},
	CompletedWaitToClose: {},
	PressedOutside: {},
	PressedKey: { key: PreviewKey },
	TypedQuery: { value: Schema.String },
	HoveredRow: { index: Schema.Int, at: Point },
	ClickedRow: { id: TabId },
	ClickedFolder: {},
	RightClickedFolder: { x: Schema.Finite, y: Schema.Finite },
	CompletedWaitForExit: {},
})

const FolderPreviewModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** What the card showed when it closed, which it keeps showing while it fades. */
	leaving: Schema.NullOr(BrowserState),
	/** Whether the pointer is over the card or the folder's header, which keeps it open. */
	hovered: Schema.Boolean,
	/** Whether the card has taken the keyboard, which it does once the pointer comes onto it. */
	keyboard: Schema.Boolean,
	query: Schema.String,
	/** The highlighted row among those that match, from the first; Enter opens it. */
	highlighted: Schema.Int,
	/**
	 * Where the pointer was when it last lit a row. Rows that scroll or change under a still pointer report a
	 * hover at the same place, which must not take the light from the arrow keys.
	 */
	pointer: Schema.NullOr(Point),
	focusRev: Schema.Int,
	reveal: Schema.NullOr(Schema.Struct({ index: Schema.Int, rev: Schema.Int })),
})
type FolderPreviewModel = typeof FolderPreviewModel.Type

const FolderPreviewDef = UI.core({
	name: "FolderPreview",
	model: FolderPreviewModel,
	message: FolderPreviewMessage,
})

/**
 * How long the card stays once the pointer has left it and the header: long enough to cross the gap
 * between them, or to come back after overshooting.
 */
class WaitToClose extends Command.Service<WaitToClose>()("folderPreview/WaitToClose", {
	args: {},
	success: FolderPreviewMessage,
	mode: "switch",
}) {
	static readonly layer = this.toLayer(
		Effect.succeed(() =>
			Effect.sleep("160 millis").pipe(Effect.as(FolderPreviewMessage.CompletedWaitToClose())),
		),
	)
}

/** The preview while it is open, which is all that says it is. */
const openOf = (browser: BrowserState | null) =>
	hasOverlay(browser, "FolderPreview") ? browser.overlay : null

const shownOf = (model: FolderPreviewModel) =>
	openOf(model.browser) !== null ? model.browser : model.leaving

const rowsOf = (model: FolderPreviewModel): ReadonlyArray<Tab> => {
	const browser = shownOf(model)
	const open = openOf(browser)
	return browser === null || open === null ? [] : previewRows(browser.tabs, open.order, model.query)
}

const open = (id: TabId) => send(ShellCommand.cases.SelectTab.make({ id }))

/** Whether the open card has yet to take the keyboard, which it does once. */
const taking = (model: FolderPreviewModel) => !model.keyboard && openOf(model.browser) !== null
const takeKeyboard = send(ShellCommand.cases.TakeOverlayKeyboard.make({}))

const FolderPreviewNoDeps = FolderPreviewDef.make({
	init: () => ({
		browser: null,
		leaving: null,
		hovered: true,
		keyboard: false,
		query: "",
		highlighted: 0,
		pointer: null,
		focusRev: 0,
		reveal: null,
	}),
	update: {
		ChangedBrowserState: ($, { state }) => {
			const was = openOf($.model.browser)
			const now = openOf(state)
			if (now !== null) {
				// The same folder's again: its rows may have changed or moved, so the light stays on the tab it
				// was on, or on a row near where that was.
				if (was !== null && was.folder === now.folder) {
					const lit = rowsOf($.model)[$.model.highlighted]?.id
					const rows = previewRows(state.tabs, now.order, $.model.query)
					const at = rows.findIndex((tab) => tab.id === lit)
					return $.evolve({
						browser: state,
						highlighted:
							at >= 0 ? at : Math.max(0, Math.min($.model.highlighted, rows.length - 1)),
					})
				}
				// Opened, because the pointer rests on the header: the first row lit, the keyboard left where it is.
				return $.evolve({
					browser: state,
					leaving: null,
					hovered: true,
					keyboard: false,
					query: "",
					highlighted: 0,
					pointer: null,
					reveal: null,
				})
			}
			return was !== null
				? $.evolve({ browser: state, leaving: $.model.browser }).run(
						waitForExit(FOLDER_PREVIEW_EXIT_MS, FolderPreviewMessage.CompletedWaitForExit()),
					)
				: $.evolve({ browser: state })
		},
		EnteredPreview: ($) => $.evolve({ hovered: true }),
		// On the card, it takes the keyboard from wherever it was, once, and its field has it.
		EnteredCard: ($) =>
			taking($.model)
				? $.evolve({ hovered: true, keyboard: true, focusRev: $.model.focusRev + 1 }).run(
						takeKeyboard,
					)
				: $.evolve({ hovered: true }),
		PressedQuery: ($) =>
			taking($.model)
				? $.evolve({ keyboard: true, focusRev: $.model.focusRev + 1 }).run(takeKeyboard)
				: $.model,
		LeftPreview: ($) => $.evolve({ hovered: false }).run(WaitToClose.make({})),
		CompletedWaitToClose: ($) =>
			openOf($.model.browser) !== null && !$.model.hovered ? $.run(closeOverlay) : $.model,
		PressedOutside: ($) => {
			if (openOf($.model.browser) !== null) return $.run(closeOverlay)
			// A press while it fades is meant for the page: the exit ends now, so the next one lands.
			return $.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit)
		},
		PressedKey: ($, { key }) => {
			const rows = rowsOf($.model)
			const step = (by: number) => {
				if (rows.length === 0) return $.model
				const highlighted = ($.model.highlighted + by + rows.length) % rows.length
				return $.evolve({
					highlighted,
					reveal: { index: highlighted, rev: ($.model.reveal?.rev ?? 0) + 1 },
				})
			}
			return Match.value(key).pipe(
				Match.when("Escape", () => $.run(closeOverlay)),
				Match.when("ArrowDown", () => step(1)),
				Match.when("ArrowUp", () => step(-1)),
				Match.when("Enter", () => {
					const tab = rows[$.model.highlighted]
					return tab === undefined ? $.model : $.run(closeOverlay).run(open(tab.id))
				}),
				Match.exhaustive,
			)
		},
		TypedQuery: ($, { value }) => $.evolve({ query: value, highlighted: 0 }),
		HoveredRow: ($, { index, at }) =>
			$.model.pointer?.x === at.x && $.model.pointer.y === at.y
				? $.model
				: $.evolve({ highlighted: index, pointer: at }),
		// Closed first: shown before, the tab would jump to the top of the card's rows as it goes.
		ClickedRow: ($, { id }) => $.run(closeOverlay).run(open(id)),
		// The folder's menu, from its header under the card, as the header's own right-click opens it.
		RightClickedFolder: ($, { x, y }) => {
			const preview = openOf($.model.browser)
			return preview === null
				? $.model
				: $.run(
						send(
							ShellCommand.cases.ShowFolderMenu.make({
								id: preview.folder,
								x: Math.round(x),
								y: Math.round(y),
							}),
						),
					)
		},
		ClickedFolder: ($) => {
			const preview = openOf($.model.browser)
			return preview === null
				? $.model
				: $.run(send(ShellCommand.cases.ToggleFolderCollapsed.make({ id: preview.folder }))).run(
						closeOverlay,
					)
		},
		CompletedWaitForExit: ($) =>
			$.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit),
	},
	subscriptions: ({ model }) => [
		Subscription.make(
			"browserState",
			Stream.unwrap(
				ShellBridge.useSync((bridge) => bridge.statesWhen((state) => openOf(state) !== null)),
			).pipe(Stream.map((state) => FolderPreviewMessage.ChangedBrowserState({ state }))),
		),
		// Escape closes it wherever the keyboard is, as the other overlays do.
		openOf(model.browser) !== null &&
			HtmlSubscription.onDocument("keydown", ({ key }) =>
				key === "Escape" ? FolderPreviewMessage.PressedKey({ key: "Escape" }) : undefined,
			),
	],
	view: (h, model) => {
		const leaving = openOf(model.browser) === null
		const browser = shownOf(model)
		const preview = openOf(browser)
		const openNow = browser !== null && preview !== null
		const rows = openNow ? rowsOf(model) : []
		const name = openNow
			? (browser.folders.find((each) => each.id === preview.folder)?.name ?? "Folder")
			: ""
		return h
			.extension(FolderPreviewOverlay, {
				open: openNow,
				leaving: openNow && leaving,
				name,
				query: model.query,
				highlighted: model.highlighted,
				focusRev: model.focusRev,
				reveal: openNow && !leaving ? model.reveal : null,
				rows: rows.map((tab) => {
					const title = titleOf(tab)
					return {
						id: tab.id,
						title,
						url: tab.url,
						favicon: tab.favicon,
						letter: firstGlyph(title).toUpperCase(),
					}
				}),
			})
			.on("pressOutside", () => FolderPreviewMessage.PressedOutside())
			.on("leavePreview", () => FolderPreviewMessage.LeftPreview())
			.on("enterPreview", () => FolderPreviewMessage.EnteredPreview())
			.on("clickFolder", () => FolderPreviewMessage.ClickedFolder())
			.on("rightClickFolder", ({ x, y }) => FolderPreviewMessage.RightClickedFolder({ x, y }))
			.on("enterCard", () => FolderPreviewMessage.EnteredCard())
			.on("pressQuery", () => FolderPreviewMessage.PressedQuery())
			.on("inputQuery", ({ value }) => FolderPreviewMessage.TypedQuery({ value }))
			.on("keyQuery", ({ key }) =>
				isPreviewKey(key)
					? FolderPreviewMessage.PressedKey({ key })
					: FolderPreviewMessage.EnteredPreview(),
			)
			.on("hoverRow", ({ index, x, y }) => FolderPreviewMessage.HoveredRow({ index, at: { x, y } }))
			.on("clickRow", ({ id }) => FolderPreviewMessage.ClickedRow({ id: TabId.make(id) }))
	},
})

export const FolderPreview = FolderPreviewNoDeps.pipe(
	Component.provide(Layer.mergeAll(WaitToClose.layer, WaitForExit.layer, SendShellCommand.layer)),
)
