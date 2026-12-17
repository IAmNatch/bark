/**
 * Settings ▸ Profiles: each profile's name, to type over, its theme and a switch to it, a profile to add, and
 * sync. A name being typed is this page's own draft: saved on Enter, when its field is left or the sheet
 * closes, and put back by Escape or the sheet opening (`signals.ts`).
 */
import {
	ActionId,
	BrowserState,
	DEFAULT_PROFILE_ID,
	type Profile,
	ProfileId,
	ShellCommand,
} from "@bark/protocol"
import { Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Icon, ProfileMark } from "../Icon.ts"
import { isMac, shortcutText } from "../keys.ts"
import { runAction, send, SendShellCommand } from "../SendShellCommand.ts"
import { SyncSettings } from "../SyncSettings.ts"
import { ActionButton as ActionButtonOf, Group, Page } from "./parts.ts"
import { DraftEvents, type PutBack, SheetSignal, sheetSignals } from "./signals.ts"
import { settingsPart } from "./part.ts"

const ProfilesMessage = UiSchema.TaggedEnum({
	Signaled: { signal: SheetSignal },
	ClickedAction: { id: ActionId },
	ClickedProfile: { id: ProfileId },
	ClickedProfileMore: { id: ProfileId, x: Schema.Finite, y: Schema.Finite },
	UpdatedProfileName: { id: ProfileId, value: Schema.String },
	PressedProfileNameEnter: {},
	BlurredProfileName: {},
})

const ProfilesModel = Schema.Struct({
	/** A profile's name as it is being typed, saved on Enter or when the field is left. */
	nameDraft: Schema.NullOr(Schema.Struct({ id: ProfileId, name: Schema.String })),
})
type ProfilesModel = typeof ProfilesModel.Type

const ProfilesDef = Html.component({
	name: "ProfilesSettings",
	props: BrowserState,
	model: ProfilesModel,
	message: ProfilesMessage,
	events: DraftEvents,
})
type H = Component.Helper<typeof ProfilesDef>
type Up = Component.Update<ProfilesModel, typeof ProfilesMessage.Type, typeof DraftEvents.Type, BrowserState>

/** A button that runs one of the browser's actions, dimmed while the action can do nothing. */
const ActionButton = (h: H, browser: BrowserState, id: ActionId, label?: string, primary = false) =>
	ActionButtonOf(h, browser, id, (id) => ProfilesMessage.ClickedAction({ id }), label, primary)

/** Escape puts a name being typed back. */
const putBackOf = (model: ProfilesModel): PutBack => (model.nameDraft === null ? "Nothing" : "Always")

/** `$.evolve(patch)`, telling the sheet when it changes what Escape would put back. */
const evolve = ($: Up, patch: Partial<ProfilesModel>) => {
	const putBack = putBackOf({ ...$.model, ...patch })
	return putBack === putBackOf($.model)
		? $.evolve(patch)
		: $.evolve(patch).emit(DraftEvents.ChangedPutBack({ putBack }))
}

/** The command that saves the typed name, if one was typed; the shell ignores a blank one. */
const saveName = (model: ProfilesModel) =>
	model.nameDraft === null
		? null
		: send(ShellCommand.cases.RenameProfile.make({ id: model.nameDraft.id, name: model.nameDraft.name }))

/** The typed name saved, if one was typed, and the draft let go. */
const saved = ($: Up) => {
	const save = saveName($.model)
	return save === null ? $.model : evolve($, { nameDraft: null }).run(save)
}

const ProfileRow = (h: H, profile: Profile, browser: BrowserState, draft: ProfilesModel["nameDraft"]) => {
	const active = profile.id === browser.activeProfileId
	const theme = browser.themes.find((each) => each.id === profile.themeId)
	const name = draft !== null && draft.id === profile.id ? draft.name : profile.name
	return h.div.attrs(settingsPart("settings-row", { active })).children(
		h.span
			.attrs(settingsPart("settings-profile-icon"))
			.attr("data-theme", profile.themeId)
			.children(ProfileMark(h, profile)),
		h.div.attrs(settingsPart("settings-row-text")).children(
			h.input
				.attrs(settingsPart("settings-profile-name"))
				.attrs({
					type: "text",
					"aria-label": `Name of ${profile.name}`,
					spellcheck: "false",
					autocomplete: "off",
				})
				// The Private profile is always called Private.
				.prop("readOnly", profile.private)
				.value(name)
				.on("input", ({ value }) => ProfilesMessage.UpdatedProfileName({ id: profile.id, value }))
				// Escape is the sheet's (`PressedEscape`): taken here too, the same press would put the
				// name back and then, with no name left to put back, close the sheet.
				.on("keydown", ({ key, composing }) =>
					composing || key !== "Enter" ? undefined : ProfilesMessage.PressedProfileNameEnter(),
				)
				.on("blur", ProfilesMessage.BlurredProfileName()),
			h.span
				.attrs(settingsPart("settings-row-detail"))
				.children(
					(profile.private
						? ["Cleared when you close this profile or quit Bark"]
						: [theme?.name ?? "", profile.id === DEFAULT_PROFILE_ID ? "Default profile" : ""]
					)
						.filter((part) => part !== "")
						.join(" · "),
				),
		),
		h.div.attrs(settingsPart("settings-row-control")).children(
			active
				? h.span.attrs(settingsPart("settings-status")).children(Icon(h, "check"), "Active")
				: h.button
						.attrs(settingsPart("settings-button"))
						.on("click", ProfilesMessage.ClickedProfile({ id: profile.id }))
						.children("Switch"),
			h.button
				.attrs(settingsPart("settings-icon-button"))
				.attrs({
					"aria-label": `More for ${profile.name}`,
					title: profile.private ? "Close Private Profile" : "Icon, colour and delete",
				})
				.on("click", ({ x, y }) => ProfilesMessage.ClickedProfileMore({ id: profile.id, x, y }))
				.children(Icon(h, "more")),
		),
	)
}

const Profiles = (h: H, browser: BrowserState, model: ProfilesModel) => {
	const mac = isMac(browser)
	return [
		h.p
			.attrs(settingsPart("settings-intro"))
			.children(
				`Each profile keeps its own tabs, history, sign-ins and extensions. Swipe the sidebar or press ${shortcutText("⌃1", mac)}–${shortcutText("⌃9", mac)} to switch.`,
			),
		Group(
			h,
			null,
			browser.profiles.map((profile) => ProfileRow(h, profile, browser, model.nameDraft)),
		),
		h.div
			.attrs(settingsPart("settings-group-foot"))
			.children(ActionButton(h, browser, "NewProfile", "New profile", true)),
		browser.sync && SyncSettings(h, { key: browser.activeProfileId, props: browser.sync }),
	]
}

export const ProfilesSettings = ProfilesDef.make({
	init: () => ({ nameDraft: null }),
	update: {
		Signaled: ($, { signal }) =>
			SheetSignal.match(signal, {
				OpenedSheet: () => evolve($, { nameDraft: null }),
				// A name still being typed is kept, as leaving its field would.
				ClosedSheet: () => saved($),
				SwitchedProfile: () => $.model,
				ReceivedExtensions: () => $.model,
				// Escape in a name being typed puts the name back first; a second one closes the sheet.
				PressedEscape: ({ page }) => (page === "Profiles" ? evolve($, { nameDraft: null }) : $.model),
			}),
		ClickedAction: ($, { id }) => $.run(runAction(id)),
		ClickedProfile: ($, { id }) => $.run(send(ShellCommand.cases.SelectProfile.make({ id }))),
		ClickedProfileMore: ($, { id, x, y }) =>
			$.run(send(ShellCommand.cases.ShowProfileMenu.make({ id, x: Math.round(x), y: Math.round(y) }))),
		UpdatedProfileName: ($, { id, value }) => {
			// Typing in another profile's field first keeps what was typed in the last one.
			const save = $.model.nameDraft !== null && $.model.nameDraft.id !== id ? saveName($.model) : null
			const next = evolve($, { nameDraft: { id, name: value } })
			return save === null ? next : next.run(save)
		},
		PressedProfileNameEnter: saved,
		BlurredProfileName: saved,
	},
	subscriptions: () => [sheetSignals((signal) => ProfilesMessage.Signaled({ signal }))],
	view: (h, model) => Page(h).children(Profiles(h, h.props, model)),
}).pipe(Component.provide(SendShellCommand.layer))
