/**
 * A Little Arc's "Open in" menu (its ⌄, ⇧⌘O), after Arc's: a "Search Spaces…" field over a row a profile,
 * the Little Arc's own profile first, then the rest in the sidebar's order. Typing keeps the rows whose
 * name has it; with none, the menu says No results. A row, or Enter on the highlighted one, moves the page
 * into that profile's Today tabs in the main window (`MoveLittleArc`); Escape closes the menu.
 *
 * The shell lays it in a view of its own over the Little Arc's page, at its top right corner, as tall as
 * its rows (`littleMoveListHeight`), and loads the UI's build with `?view=little-menu&id=…` for it.
 */
import {
	BrowserState,
	LittleArcId,
	littleMoveRows,
	type Profile,
	ProfileId,
	ShellCommand,
} from "@bark/protocol"
import { Component, Subscription, UiSchema } from "@effect/ui"
import { Legacy as UI } from "@mapletechlabs/tessera/ui"
import { Schema, Stream } from "effect"
import { send, SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { firstGlyph } from "./tabs.ts"
import { LittleMoveCard } from "./tessera/overlays.ts"

const LittleMoveMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	UpdatedSearch: { value: Schema.String },
	PressedKey: { key: Schema.String },
	HoveredRow: { index: Schema.Int },
	ClickedRow: { profile: ProfileId },
})

const LittleMoveModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	search: Schema.String,
	/** The row Enter picks, which the arrow keys and the pointer move. */
	highlighted: Schema.Int,
	/** Incremented when the menu opens, so the host focuses the search field. */
	focusRev: Schema.Int,
})

const LittleMoveDef = UI.core({
	name: "LittleMoveMenu",
	props: Schema.Struct({ id: LittleArcId }),
	model: LittleMoveModel,
	message: LittleMoveMessage,
})

/** The menu's rows for what is typed, as the shell sizes the menu for them. */
const rowsOf = (browser: BrowserState | null, id: LittleArcId, search: string): ReadonlyArray<Profile> => {
	const little = browser?.littleArcs.find((each) => each.id === id)
	if (browser === null || little === undefined) return []
	const movable = browser.profiles.filter((each) => !each.private)
	return littleMoveRows(movable, little.profile, search)
}

const move = (id: LittleArcId, profile: ProfileId) =>
	send(ShellCommand.cases.MoveLittleArc.make({ id, profile }))
const close = (id: LittleArcId) => send(ShellCommand.cases.ShowLittleArcMove.make({ id, shown: false }))

export const LittleMoveMenu = LittleMoveDef.make({
	init: () => ({ browser: null, search: "", highlighted: 0, focusRev: 0 }),
	update: {
		ChangedBrowserState: ($, { state }) => {
			const before = $.model.browser?.littleArcs.find((each) => each.id === $.props.id)?.move ?? null
			const after = state.littleArcs.find((each) => each.id === $.props.id)?.move ?? null
			// Opened again: an empty search, the first row, and the keyboard in the field.
			if (before === null && after !== null)
				return $.evolve({
					browser: state,
					search: "",
					highlighted: 0,
					focusRev: $.model.focusRev + 1,
				})
			// A profile gone (deleted, or made Private) leaves the highlight on a row that is still there.
			const rows = rowsOf(state, $.props.id, $.model.search).length
			return $.evolve({
				browser: state,
				highlighted: Math.max(0, Math.min($.model.highlighted, rows - 1)),
			})
		},
		UpdatedSearch: ($, { value }) =>
			$.evolve({ search: value, highlighted: 0 }).run(
				send(ShellCommand.cases.SearchLittleArcMove.make({ id: $.props.id, search: value })),
			),
		PressedKey: ($, { key }) => {
			const rows = rowsOf($.model.browser, $.props.id, $.model.search)
			if (key === "Escape") return $.run(close($.props.id))
			if (key === "Enter") {
				const row = rows[$.model.highlighted]
				return row === undefined ? $.model : $.run(move($.props.id, row.id))
			}
			if (rows.length === 0) return $.model
			const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0
			return $.evolve({
				highlighted: ((($.model.highlighted + step) % rows.length) + rows.length) % rows.length,
			})
		},
		HoveredRow: ($, { index }) => $.evolve({ highlighted: index }),
		ClickedRow: ($, { profile }) => $.run(move($.props.id, profile)),
	},
	subscriptions: () => [
		Subscription.make(
			"browserState",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.states)).pipe(
				Stream.map((state) => LittleMoveMessage.ChangedBrowserState({ state })),
			),
		),
	],
	view: (h, model) => {
		const rows = rowsOf(model.browser, h.props.id, model.search)
		return h
			.extension(LittleMoveCard, {
				search: model.search,
				focusRev: model.focusRev,
				rows: rows.map((row, index) => ({
					id: row.id,
					letter: firstGlyph(row.name),
					name: row.name,
					highlighted: index === model.highlighted,
				})),
			})
			.on("input", ({ value }) => LittleMoveMessage.UpdatedSearch({ value }))
			.on("key", ({ key }) => LittleMoveMessage.PressedKey({ key }))
			.on("hoverRow", ({ index }) => LittleMoveMessage.HoveredRow({ index }))
			.on("clickRow", ({ id }) => LittleMoveMessage.ClickedRow({ profile: ProfileId.make(id) }))
	},
}).pipe(Component.provide(SendShellCommand.layer))
