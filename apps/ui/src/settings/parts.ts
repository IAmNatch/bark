/**
 * The parts every Settings page is made of: a titled group of rows, each a label and what it says on the left
 * and its control on the right. They take any component's `h`, so each page, a component of its own with its
 * own messages, draws them as the sheet does.
 */
import {
	type ActionId,
	actionAvailable,
	actionOf,
	actionTitle,
	type BrowserState,
	type Profile,
} from "@bark/protocol"
import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { type Glyph, Icon } from "../Icon.ts"
import { NativeClass } from "../rune/native-contract.ts"
import { RadioButton } from "../SheetControls.ts"

/**
 * The scrolling column a page's groups sit in. The sheet draws one per page, and a page that is a component of
 * its own draws it as its root, so the sheet's tree is the same either way.
 */
export const Page = <M>(h: Html.H<M>) => h.div.class("settings-content")

export const activeProfileOf = (browser: BrowserState): Profile | undefined =>
	browser.profiles.find((each) => each.id === browser.activeProfileId)

export const Group = <M>(h: Html.H<M>, title: string | null, rows: ReadonlyArray<View.Input<M>>) =>
	h.section
		.class("settings-group")
		.children(
			title === null ? null : h.h3.class("settings-group-title").children(title),
			h.div.class("settings-card").children(...rows),
		)

export const Row = <M>(h: Html.H<M>, label: string, detail: string | null, control: View.Input<M>) =>
	h.div
		.class("settings-row")
		.children(
			h.div
				.class("settings-row-text")
				.children(
					h.span.class("settings-row-label").children(label),
					detail === null ? null : h.span.class("settings-row-detail").children(detail),
				),
			h.div.class("settings-row-control").children(control),
		)

export const Switch = <M>(h: Html.H<M>, label: string, on: boolean, message: M, disabled = false) =>
	h.button
		.disabled(disabled)
		.class(NativeClass.settingsSwitch, on && "on")
		.attrs({ role: "switch", "aria-checked": String(on), "aria-label": label })
		.on("click", message)
		.children(h.span.class(NativeClass.settingsSwitchKnob))

/**
 * Radio buttons drawn as one segmented control. Only the selected one is in the Tab order; the arrow keys
 * select its neighbours, as a radio group's do.
 */
export const Segmented = <M, A extends string>(
	h: Html.H<M>,
	label: string,
	choices: ReadonlyArray<{ readonly value: A; readonly label: string; readonly glyph?: Glyph }>,
	selected: A,
	message: (value: A) => M,
	preview?: (value: A) => View.Input<M>,
) => {
	const values = choices.map(({ value }) => value)
	return h.div
		.class("settings-segmented", preview !== undefined && "settings-previews")
		.attrs({ role: "radiogroup", "aria-label": label })
		.children(
			choices.map((choice) =>
				RadioButton(h, values, choice.value, selected, message)
					.class("settings-segment", choice.value === selected && "selected")
					.children(
						preview?.(choice.value),
						choice.glyph === undefined ? null : Icon(h, choice.glyph),
						choice.label,
					),
			),
		)
}

/** A button that runs one of the browser's actions, dimmed while the action can do nothing. */
export const ActionButton = <M>(
	h: Html.H<M>,
	browser: BrowserState,
	id: ActionId,
	message: (id: ActionId) => M,
	label = actionTitle(actionOf(id), browser),
	primary = false,
) =>
	h.button
		.class("settings-button", primary && NativeClass.primary)
		.disabled(!actionAvailable(id, browser))
		.on("click", message(id))
		.children(label)
