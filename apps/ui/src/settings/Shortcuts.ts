/**
 * Settings ▸ Shortcuts, as Arc's: every action's keys, to change, and who gets them while a website has the
 * keyboard. The search finds an action by its name or its keys spelled out ("command e" finds ⌘E). What is typed
 * in it is the page's own, kept while the sheet shows another section.
 */
import {
	ActionId,
	BrowserState,
	priorityOf,
	ShellCommand,
	SHORTCUT_PRIORITIES,
	shortcutChanged,
	shortcutOf,
	ShortcutPriority,
	shortcutPriorityDescription,
	shortcutPriorityLabel,
} from "@bark/protocol"
import { Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Icon } from "../Icon.ts"
import { isMac } from "../keys.ts"
import { send, SendShellCommand } from "../SendShellCommand.ts"
import { Shortcut } from "../SheetControls.ts"
import { shortcutMatches } from "../shortcut-list.ts"
import { Group, Page, Row } from "./parts.ts"
import { settingsPart } from "./part.ts"
import { palettePart } from "../palette-part.ts"
import { ariaFlag } from "../aria.ts"

const ShortcutsMessage = UiSchema.TaggedEnum({
	PressedShortcutSearch: {},
	UpdatedShortcutQuery: { value: Schema.String },
	ClickedRecordShortcut: { id: ActionId },
	ChangedShortcutPriority: { id: ActionId, priority: Schema.String },
	ClickedResetShortcut: { id: Schema.NullOr(ActionId) },
})

const ShortcutsDef = Html.component({
	name: "ShortcutsSettings",
	props: BrowserState,
	model: Schema.Struct({
		/** What is typed in the search: an action's name, or keys spelled out ("command e"). */
		shortcutQuery: Schema.String,
	}),
	message: ShortcutsMessage,
})
type H = Component.Helper<typeof ShortcutsDef>

const isPriority = Schema.is(ShortcutPriority)

/** Stops Settings ▸ Shortcuts listening for keys. */
export const stopListening = send(ShellCommand.cases.RecordShortcut.make({ id: null }))

/**
 * One action's row: its keys, which a click listens for anew (the next keys pressed become its, Delete takes them
 * away, Escape keeps them), who gets them first while a website has the keyboard, and a reset once changed.
 */
const ShortcutRowView = (h: H, browser: BrowserState, title: string, id: ActionId) => {
	const mac = isMac(browser)
	const listening = browser.recordingShortcut === id
	const keys = shortcutOf(id, browser.keyBindings)
	const priority = priorityOf(id, browser.keyBindings)
	return h.div
		.attrs(settingsPart("settings-row"))
		.attr("data-action", id)
		.children(
			h.div
				.attrs(settingsPart("settings-row-text"))
				.children(
					h.span.attrs(settingsPart("settings-row-label")).children(title),
					listening &&
						h.span
							.attrs(settingsPart("settings-row-detail"))
							.attr("role", "status")
							.children("Press the new keys. Delete removes them, Escape keeps them."),
				),
			h.div.attrs(settingsPart("settings-row-control")).children(
				h.button
					.attrs(settingsPart("settings-button", { primary: listening }))
					.attrs({
						"aria-label": `${title} shortcut`,
						"aria-pressed": ariaFlag(listening),
					})
					.on("click", ShortcutsMessage.ClickedRecordShortcut({ id }))
					.children(listening ? "Type Shortcut…" : keys === null ? "None" : Shortcut(h, keys, mac)),
				h.select
					.attrs(settingsPart("settings-select"))
					.attr("aria-label", `${title} priority`)
					.attr("title", shortcutPriorityDescription(priority))
					.disabled(keys === null)
					.value(priority)
					.on("change", ({ value }) =>
						ShortcutsMessage.ChangedShortcutPriority({ id, priority: value }),
					)
					.children(
						SHORTCUT_PRIORITIES.map((each) =>
							h.option
								.attr("value", each)
								.selected(each === priority)
								.children(shortcutPriorityLabel(each)),
						),
					),
				shortcutChanged(id, browser.keyBindings) &&
					h.button
						.attrs(settingsPart("settings-button"))
						.attr("aria-label", `Reset ${title} shortcut`)
						.on("click", ShortcutsMessage.ClickedResetShortcut({ id }))
						.children("Reset"),
			),
		)
}

export const ShortcutsSettings = ShortcutsDef.make({
	init: () => ({ shortcutQuery: "" }),
	update: {
		// Back in the search, keys are for it: Delete edits the search, not the shortcut listened for.
		PressedShortcutSearch: ($) => ($.props.recordingShortcut == null ? $.model : $.run(stopListening)),
		UpdatedShortcutQuery: ($, { value }) =>
			$.props.recordingShortcut == null
				? $.evolve({ shortcutQuery: value })
				: $.evolve({ shortcutQuery: value }).run(stopListening),
		// A second click on the keys being listened for stops listening.
		ClickedRecordShortcut: ($, { id }) =>
			$.run(
				send(
					ShellCommand.cases.RecordShortcut.make({
						id: $.props.recordingShortcut === id ? null : id,
					}),
				),
			),
		ChangedShortcutPriority: ($, { id, priority }) =>
			isPriority(priority)
				? $.run(send(ShellCommand.cases.SetShortcutPriority.make({ id, priority })))
				: $.model,
		ClickedResetShortcut: ($, { id }) => $.run(send(ShellCommand.cases.ResetShortcut.make({ id }))),
	},
	view: (h, { shortcutQuery }) => {
		const browser = h.props
		// Only the actions' rows: a section left with only the numbered keys, which none can change, goes too.
		const sections = shortcutMatches(shortcutQuery, browser, true).flatMap((section) => {
			const rows = section.rows.flatMap(({ action, title }) =>
				action === undefined ? [] : [{ action, title }],
			)
			return rows.length === 0 ? [] : [{ title: section.title, rows }]
		})
		const changed =
			Object.keys(browser.keyBindings.keys).length + Object.keys(browser.keyBindings.priorities).length
		return Page(h).children(
			h.p
				.attrs(settingsPart("settings-intro"))
				.children(
					"Click a shortcut to change its keys. While a website has the keyboard, Prefer Websites lets it use the keys first, and Use Both gives them to Bark when pressed twice.",
				),
			h.div.attrs(palettePart("palette-field")).children(
				Icon(h, "search"),
				h.input
					.attrs({
						type: "text",
						"aria-label": "Search shortcuts",
						placeholder: "Search by name or keys, like “command e”",
						spellcheck: "false",
						autocomplete: "off",
					})
					.value(shortcutQuery)
					.on("pointerdown", ShortcutsMessage.PressedShortcutSearch())
					.on("focus", ShortcutsMessage.PressedShortcutSearch())
					.on("input", ({ value }) => ShortcutsMessage.UpdatedShortcutQuery({ value })),
			),
			...(sections.length === 0
				? [h.p.attrs(settingsPart("settings-empty")).children("No shortcuts match.")]
				: sections.map((section) =>
						Group(
							h,
							section.title,
							section.rows.map((row) => ShortcutRowView(h, browser, row.title, row.action)),
						),
					)),
			Group(h, null, [
				Row(
					h,
					"Reset all shortcuts",
					"Use Bark’s keys and priorities for every action.",
					h.button
						.attrs(settingsPart("settings-button"))
						.disabled(changed === 0)
						.on("click", ShortcutsMessage.ClickedResetShortcut({ id: null }))
						.children("Reset All"),
				),
			]),
		)
	},
}).pipe(Component.provide(SendShellCommand.layer))
