/**
 * Settings (⌘, or Bark ▸ Settings…): the browser's preferences in one sheet, by section down its side.
 * Nothing here is a setting of its own: each control sends the command its menu item, the palette or the
 * sidebar already sends (the address bar's place, the Archive's wait, themes, profiles, extensions' pins,
 * agent control, updates), so the sheet and those stay one source of truth, `BrowserState`.
 */
import { BrowserState, hasOverlay, SettingsSection, supports } from "@bark/protocol"
import { Component, Subscription, UiSchema } from "@effect/ui"
import { HtmlSubscription } from "@effect/ui/html"
import { type IconName, type TabTint, UI } from "@mapletechlabs/tessera/ui"
import { Layer, Match, Schema, Stream } from "effect"
import { barkScreen } from "./tessera/screen.ts"
import { barkThemes, settingsStyles } from "./design/index.ts"
import { SendShellCommand } from "./SendShellCommand.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { closeOverlay, finishExit, PALETTE_EXIT_MS, WaitForExit, waitForExit } from "./overlay-exit.ts"
import { AboutSettings } from "./settings/About.ts"
import { AgentsSettings } from "./settings/Agents.ts"
import { AppearanceSettings } from "./settings/Appearance.ts"
import { ExtensionsSettings } from "./settings/Extensions.ts"
import { GeneralSettings } from "./settings/General.ts"
import { PrivacySettings } from "./settings/Privacy.ts"
import { ProfilesSettings } from "./settings/Profiles.ts"
import { ShortcutsSettings, stopListening } from "./settings/Shortcuts.ts"
import { DRAFT_PAGES, DraftPage, forward, PutBack, SheetSignal, signalsLayer } from "./settings/signals.ts"
import { activeProfileOf } from "./settings/ts-parts.ts"
import { TabLayout } from "./tessera/presentation.ts"
import { BarkMark, ProfileMarkExt } from "./tessera/extensions.ts"

/** Each section's glyph and tint, as in System Settings. */
const SECTIONS: ReadonlyArray<{
	readonly section: SettingsSection
	readonly icon: IconName
	readonly tint: TabTint
}> = [
	{ section: "General", icon: "gear", tint: "gray" },
	{ section: "Appearance", icon: "paintbrush", tint: "pink" },
	{ section: "Profiles", icon: "profiles", tint: "orange" },
	{ section: "Shortcuts", icon: "keyboard", tint: "red" },
	{ section: "Extensions", icon: "integration", tint: "green" },
	{ section: "Privacy", icon: "lock", tint: "blue" },
	{ section: "Agents", icon: "robot", tint: "purple" },
	{ section: "About", icon: "sparkles", tint: "yellow" },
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

const isSection = Schema.is(SettingsSection)

const SettingsMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	ClickedSection: { section: SettingsSection },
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

const SettingsDef = barkScreen({ name: "Settings", model: SettingsModel, message: SettingsMessage })

type H = Component.Helper<typeof SettingsDef>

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
 * The section shown, each page a component of its own with its own messages, drawn as its own scrolling page.
 * A page with drafts or a search of its own is kept while another section shows, and from one opening to the
 * next, as the sheet always kept them; the others start over each time.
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
	return h.scroll
		.style(settingsStyles.nav)
		.inset("none")
		.children(
			h.stack
				.style(settingsStyles.navHeader)
				.axis("horizontal")
				.align("center")
				.children(
					h.extension(BarkMark, { surface: "nav" }),
					h.heading.style(settingsStyles.navTitle).level("2").children("Settings"),
				),
			h.tabBar
				.annotate(UI.Presentation, "custom")
				.annotate(TabLayout, "sidebar")
				.appearance("page")
				.tabs(
					sections.map((each) => ({
						id: each.section,
						label: each.section,
						icon: each.icon,
						tint: each.tint,
					})),
				)
				.selected(section)
				.on("change", ({ id }) =>
					isSection(id) ? SettingsMessage.ClickedSection({ section: id }) : undefined,
				),
			profile !== undefined &&
				h.item
					.appearance("account")
					.title(profile.name)
					.leading(h.extension(ProfileMarkExt, { icon: profile.icon, private: profile.private }))
					.on("press", SettingsMessage.ClickedSection({ section: "Profiles" })),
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
				// Opened, or again mid-fade: on the section asked for, or the last one.
				const section = asked ?? $.model.section
				return $.evolve({
					browser: state,
					leaving: null,
					section,
				}).run(forward(SheetSignal.cases.OpenedSheet.make({})))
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
			Stream.unwrap(ShellBridge.useSync((bridge) => bridge.statesWhen(isOpen))).pipe(
				Stream.map((state) => SettingsMessage.ChangedBrowserState({ state })),
			),
		),
	],
	view: (h, model) => {
		const browser = shownOf(model)
		const open = isOpen(model.browser)
		return h.sheet
			.annotate(UI.Presentation, "custom")
			.theme(barkThemes.settings)
			.open(open)
			.chrome("none")
			.detent("large")
			.fill()
			.width("wide")
			.title("Settings")
			.on("dismiss", () => SettingsMessage.PressedOutside())
			.children(
				browser !== null &&
					h.stack
						.style(settingsStyles.rootSplit)
						.axis("horizontal")
						.children(
							Nav(h, browser, model.section),
							h.stack.style(settingsStyles.panel).children(
								h.stack
									.style(settingsStyles.panelHeader)
									.axis("horizontal")
									.align("center")
									.children(
										h.heading
											.style(settingsStyles.panelTitle)
											.level("2")
											.children(model.section),
										h.button
											.style(settingsStyles.closeButton)
											.iconOnly()
											.circle()
											.icon("close")
											.label("Close")
											.on("press", SettingsMessage.ClickedClose()),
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
