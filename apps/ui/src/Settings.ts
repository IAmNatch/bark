/**
 * Settings (⌘, or Bark ▸ Settings…): the browser's preferences in one sheet, by section down its side.
 * Nothing here is a setting of its own: each control sends the command its menu item, the palette or the
 * sidebar already sends (the address bar's place, the Archive's wait, themes, profiles, extensions' pins,
 * agent control, updates), so the sheet and those stay one source of truth, `BrowserState`.
 *
 * It is drawn in the overlay's view while `BrowserState.overlay` is `Settings`, as a panel like the command
 * palette's (it borrows its look and motion from the palette layer), and fades away as the palette does.
 */
import { BrowserState, hasOverlay, SettingsSection, supports } from "@bark/protocol"
import { Component, Subscription, UiSchema } from "@effect/ui"
import { Html, HtmlCommand, HtmlSubscription } from "@effect/ui/html"
import { Layer, Match, Schema, Stream } from "effect"
import { type Glyph, Icon, ProfileMark } from "./Icon.ts"
import { SendShellCommand } from "./SendShellCommand.ts"
import { SheetClose } from "./SheetControls.ts"
import { ShellBridge } from "./ShellBridge.ts"
import {
	closeOverlay,
	finishExit,
	PALETTE_EXIT_MS,
	silent,
	WaitForExit,
	waitForExit,
} from "./overlay-exit.ts"
import { NativeClass } from "./native-contract.ts"
import { AboutSettings } from "./settings/About.ts"
import { AgentsSettings } from "./settings/Agents.ts"
import { AppearanceSettings } from "./settings/Appearance.ts"
import { activeProfileOf } from "./settings/parts.ts"
import { ExtensionsSettings } from "./settings/Extensions.ts"
import { GeneralSettings } from "./settings/General.ts"
import { PrivacySettings } from "./settings/Privacy.ts"
import { ProfilesSettings } from "./settings/Profiles.ts"
import { ShortcutsSettings, stopListening } from "./settings/Shortcuts.ts"
import { DRAFT_PAGES, DraftPage, forward, PutBack, SheetSignal, signalsLayer } from "./settings/signals.ts"
import { settingsPart } from "./settings/part.ts"
import { palettePart } from "./palette-part.ts"
import { ariaFlag } from "./aria.ts"

/** Each section's glyph, on a tile of its own colour (`.settings-tile.tile-<tint>`), as in System Settings. */
const SECTIONS: ReadonlyArray<{
	readonly section: SettingsSection
	readonly glyph: Glyph
	readonly tint: string
}> = [
	{ section: "General", glyph: "gear", tint: "graphite" },
	{ section: "Appearance", glyph: "brush", tint: "pink" },
	{ section: "Profiles", glyph: "space", tint: "orange" },
	{ section: "Shortcuts", glyph: "key", tint: "red" },
	{ section: "Extensions", glyph: "puzzle", tint: "green" },
	{ section: "Privacy", glyph: "lock", tint: "blue" },
	{ section: "Agents", glyph: "agent", tint: "indigo" },
	{ section: "About", glyph: "sparkle", tint: "cedar" },
]

/** The sections this host has something in: agent control's is left out where no agent can connect. */
const sectionsOf = (browser: Pick<BrowserState, "unsupported"> | null) =>
	supports(browser, "AgentControl") ? SECTIONS : SECTIONS.filter((each) => each.section !== "Agents")

/** The section a step of the arrow keys lands on from `section`, round at either end. */
export const steppedSection = (
	section: SettingsSection,
	by: number,
	browser: Pick<BrowserState, "unsupported"> | null = null,
): SettingsSection => {
	const sections = sectionsOf(browser)
	const at = sections.findIndex((each) => each.section === section)
	const next = sections[(at + by + sections.length) % sections.length]
	return next === undefined ? section : next.section
}

const SettingsMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	ClickedSection: { section: SettingsSection },
	PressedSectionKey: { key: Schema.String },
	/** A page that keeps drafts says what Escape would put back on it. */
	ChangedPutBack: { page: DraftPage, putBack: PutBack },
	PressedEscape: {},
	ClickedClose: {},
	PressedOutside: {},
	CompletedWaitForExit: {},
})

const SettingsModel = Schema.Struct({
	browser: Schema.NullOr(BrowserState),
	/** What the sheet showed when it closed, which it keeps showing while it fades. */
	leaving: Schema.NullOr(BrowserState),
	/** The section shown, kept from one opening to the next. */
	section: SettingsSection,
	/** What Escape would put back on each page that keeps drafts of its own, as the page last said. */
	putBack: Schema.Record(DraftPage, PutBack),
})
type SettingsModel = typeof SettingsModel.Type

const SettingsDef = Html.component({ name: "Settings", model: SettingsModel, message: SettingsMessage })

type H = Component.Helper<typeof SettingsDef>

const SectionTab = Html.ref("Settings.section", "button")

const isOpen = (browser: BrowserState | null) => hasOverlay(browser, "Settings")

/** The section the shell opened the sheet on, or `null` for the one it last showed. */
const askedSection = (browser: BrowserState | null): SettingsSection | null =>
	isOpen(browser) ? browser.overlay.section : null

/** The state it draws: the browser's while it is open, and the one it closed on while it fades. */
const shownOf = (model: SettingsModel) => (isOpen(model.browser) ? model.browser : model.leaving)

/**
 * A page that keeps drafts of its own, kept while another section shows, as it is drawn: what it says Escape
 * would put back on it reaches the sheet as `ChangedPutBack`.
 */
const draftPage = (page: DraftPage, browser: BrowserState) => ({
	key: page,
	props: browser,
	onEmit: {
		ChangedPutBack: ({ putBack }: { readonly putBack: PutBack }) =>
			SettingsMessage.ChangedPutBack({ page, putBack }),
	},
})

/**
 * The page Escape is for: the first, in Escape's order, with something to put back, where something a page shows
 * only while it is the section shown counts only then; `null` when none has anything.
 */
const escapedPage = (model: SettingsModel): DraftPage | null =>
	DRAFT_PAGES.find((page) =>
		Match.value(model.putBack[page]).pipe(
			Match.when("Nothing", () => false),
			Match.when("WhenShown", () => model.section === page),
			Match.when("Always", () => true),
			Match.exhaustive,
		),
	) ?? null

/**
 * The section shown, each page a component of its own with its own messages, drawn as its own settings-content
 * element. A page with drafts or a search of its own is kept while another section shows, and from one opening to
 * the next, as the sheet always kept them; the others start over each time.
 */
const Content = (h: H, browser: BrowserState, model: SettingsModel) =>
	Match.value(model.section).pipe(
		Match.when("General", () => h.keepAlive((s) => GeneralSettings(s, draftPage("General", browser)))),
		Match.when("Appearance", () => AppearanceSettings(h, { props: browser })),
		Match.when("Profiles", () => h.keepAlive((s) => ProfilesSettings(s, draftPage("Profiles", browser)))),
		Match.when("Extensions", () =>
			h.keepAlive((s) => ExtensionsSettings(s, draftPage("Extensions", browser))),
		),
		Match.when("Privacy", () => h.keepAlive((s) => PrivacySettings(s, draftPage("Privacy", browser)))),
		Match.when("Shortcuts", () =>
			h.keepAlive((s) => ShortcutsSettings(s, { key: "shortcuts", props: browser })),
		),
		Match.when("Agents", () => AgentsSettings(h, { props: browser })),
		Match.when("About", () => AboutSettings(h, { props: browser })),
		Match.exhaustive,
	)

/** The profile's theme carries through from the sidebar to the settings navigation. */
const Nav = (h: H, browser: BrowserState, section: SettingsSection) => {
	const profile = activeProfileOf(browser)
	const sections = sectionsOf(browser)
	const at = sections.findIndex((each) => each.section === section)
	return h.nav
		.attrs(settingsPart("settings-nav"))
		.attr("aria-label", "Settings")
		.children(
			h.div
				.attrs(settingsPart("settings-nav-head"))
				.children(
					h.span
						.attrs(settingsPart("settings-nav-mark"))
						.children(h.span.class("mark").attr("aria-hidden", "true")),
					h.h2.attrs(settingsPart("settings-title")).children("Settings"),
				),
			h.div
				.attrs(settingsPart("settings-sections"))
				.attrs({ role: "tablist", "aria-orientation": "vertical", "aria-label": "Settings" })
				.children(
					// The web slides it with `--at` on the list. A renderer with no CSS reads the row here.
					h.span
						.attrs(settingsPart("settings-nav-indicator"))
						.attrs({ "aria-hidden": "true", "data-at": String(at) }),
					sections.map((each) =>
						h.button
							.ref(SectionTab.at(each.section))
							.attrs(settingsPart("settings-section", { selected: each.section === section }))
							.attrs({
								role: "tab",
								"aria-label": each.section,
								title: each.section,
								id: `settings-tab-${each.section}`,
								"aria-selected": ariaFlag(each.section === section),
								"aria-controls": "settings-panel",
								tabindex: each.section === section ? "0" : "-1",
							})
							.on("click", SettingsMessage.ClickedSection({ section: each.section }))
							.on(
								"keydown",
								({ key }) =>
									key === "ArrowDown" || key === "ArrowUp"
										? SettingsMessage.PressedSectionKey({ key })
										: undefined,
								{ preventDefault: true },
							)
							.children(
								h.span
									.attrs(settingsPart("settings-tile", undefined, { tint: each.tint }))
									.children(Icon(h, each.glyph)),
								h.span.attrs(settingsPart("settings-section-name")).children(each.section),
							),
					),
				),
			profile === undefined
				? null
				: h.button
						.attrs(settingsPart("settings-nav-profile"))
						.attrs({
							title: `Profiles · ${profile.name}`,
							"aria-label": `Profiles, current profile ${profile.name}`,
						})
						.on("click", SettingsMessage.ClickedSection({ section: "Profiles" }))
						.children(
							h.span
								.attrs(settingsPart("settings-nav-profile-icon"))
								.children(ProfileMark(h, profile)),
							h.span.attrs(settingsPart("settings-section-name")).children(profile.name),
						),
		)
}

export const SettingsNoDeps = SettingsDef.make({
	init: () => ({
		browser: null,
		leaving: null,
		section: "General" as const,
		putBack: {
			Profiles: "Nothing",
			Extensions: "Nothing",
			Privacy: "Nothing",
			General: "Nothing",
		} as const,
	}),
	update: {
		ChangedBrowserState: ($, { state }) => {
			const wasOpen = isOpen($.model.browser)
			if (isOpen(state)) {
				const asked = askedSection(state)
				if (wasOpen) {
					// Asked again for a section while open (Clear browsing data… from the menu): it goes there.
					const section =
						asked !== null && asked !== askedSection($.model.browser) ? asked : $.model.section
					const next = $.evolve({ browser: state, section })
					return state.activeProfileId !== $.model.browser?.activeProfileId
						? next.run(forward(SheetSignal.cases.SwitchedProfile.make({})))
						: next.run(
								forward(
									SheetSignal.cases.ReceivedExtensions.make({
										ids: state.extensions.map((each) => each.id),
									}),
								),
							)
				}
				// Opened, or again mid-fade: on the section asked for, or the last one, which gets the keyboard.
				const section = asked ?? $.model.section
				return $.evolve({
					browser: state,
					leaving: null,
					section,
				})
					.run(HtmlCommand.focus(SectionTab.at(section), silent))
					.run(forward(SheetSignal.cases.OpenedSheet.make({})))
			}
			if (!wasOpen) return $.evolve({ browser: state })
			return $.evolve({ browser: state, leaving: $.model.browser })
				.run(waitForExit(PALETTE_EXIT_MS, SettingsMessage.CompletedWaitForExit()))
				.run(forward(SheetSignal.cases.ClosedSheet.make({})))
		},
		// Another section, or typing in the search, stops listening for keys: they are the field's, or nothing's.
		ClickedSection: ($, { section }) =>
			$.model.browser?.recordingShortcut == null
				? $.evolve({ section })
				: $.evolve({ section }).run(stopListening),
		PressedSectionKey: ($, { key }) => {
			const section = steppedSection($.model.section, key === "ArrowDown" ? 1 : -1, $.model.browser)
			const moved = $.evolve({ section }).run(HtmlCommand.focus(SectionTab.at(section), silent))
			return $.model.browser?.recordingShortcut == null ? moved : moved.run(stopListening)
		},
		ChangedPutBack: ($, { page, putBack }) =>
			$.evolve({ putBack: { ...$.model.putBack, [page]: putBack } }),
		PressedEscape: ($) => {
			// A page that keeps its own drafts puts one back, in the order Escape always has: a name being
			// typed in Profiles, then what Extensions holds, then a Clear asked to confirm, then General's.
			const page = escapedPage($.model)
			if (page !== null) return $.run(forward(SheetSignal.cases.PressedEscape.make({ page })))
			return isOpen($.model.browser) ? $.run(closeOverlay) : $.model
		},
		ClickedClose: ($) => $.run(closeOverlay),
		PressedOutside: ($) => {
			if (isOpen($.model.browser)) return $.run(closeOverlay)
			// A press while it fades is meant for the page: the exit ends now, so the next one lands.
			return $.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit)
		},
		CompletedWaitForExit: ($) =>
			$.model.leaving === null ? $.model : $.evolve({ leaving: null }).run(finishExit),
	},
	subscriptions: ({ model }) => [
		// Escape closes it wherever the keyboard is, as the other overlays do. A profile's menu open over
		// the sheet takes it for itself.
		isOpen(model.browser) &&
			model.browser.menu === null &&
			HtmlSubscription.onDocument("keydown", ({ key }) =>
				key === "Escape" ? SettingsMessage.PressedEscape() : undefined,
			),
		Subscription.make(
			"browserState",
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.states)).pipe(
				Stream.map((state) => SettingsMessage.ChangedBrowserState({ state })),
			),
		),
	],
	view: (h, model) => {
		const browser = shownOf(model)
		const open = isOpen(model.browser)
		if (browser === null) return h.div.attrs(palettePart("palette-layer"))
		return h.div.attrs(palettePart("palette-layer", { open: open, leaving: !open })).children(
			h.div.attrs(palettePart("palette-backdrop")).on("pointerdown", SettingsMessage.PressedOutside()),
			h.div
				.attrs(palettePart("palette", undefined, { sheet: "settings" }))
				.attrs({ role: "dialog", "aria-modal": "true", "aria-label": "Settings" })
				.attr("inert", open ? undefined : "")
				.children(
					Nav(h, browser, model.section),
					h.div
						.attrs(settingsPart("settings-panel"))
						.attrs({
							id: "settings-panel",
							role: "tabpanel",
							"aria-labelledby": `settings-tab-${model.section}`,
						})
						.children(
							h.div
								.attrs(settingsPart("settings-panel-head"))
								.children(
									h.h2.attrs(settingsPart("settings-panel-title")).children(model.section),
									SheetClose(h, SettingsMessage.ClickedClose()),
								),
							// Give each section a fresh scroll position, also when the menu selects it.
							Content(h, browser, model),
						),
				),
		)
	},
	// One channel to the pages for each sheet.
}).pipe(Component.provide(signalsLayer, { local: true }))

export const Settings = SettingsNoDeps.pipe(
	Component.provide(Layer.mergeAll(WaitForExit.layer, SendShellCommand.layer)),
)
