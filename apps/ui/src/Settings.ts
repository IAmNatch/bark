/**
 * Settings (⌘, or Bark ▸ Settings…): the browser's preferences in one sheet, by section down its side.
 * Nothing here is a setting of its own: each control sends the command its menu item, the palette or the
 * sidebar already sends (the address bar's place, the Archive's wait, themes, profiles, extensions' pins,
 * agent control, updates), so the sheet and those stay one source of truth, `BrowserState`.
 *
 * It is drawn in the overlay's view while `BrowserState.overlay` is `Settings`, as a panel like the command
 * palette's (it borrows its look and motion from `.palette-layer`), and fades away as the palette does.
 */
import {
	type BlockingSubscription,
	BrowserState,
	hasOverlay,
	BrowsingData,
	CLEAR_RANGES,
	ClearRange,
	clearRangeLabel,
	DEFAULT_BROWSING_DATA,
	SettingsSection,
	ShellCommand,
	supports,
} from "@bark/protocol"
import { Component, Subscription, UiSchema } from "@effect/ui"
import { Html, HtmlCommand, HtmlSubscription } from "@effect/ui/html"
import { Layer, Match, Schema, Stream } from "effect"
import { type Glyph, Icon, ProfileMark } from "./Icon.ts"
import { send, SendShellCommand } from "./SendShellCommand.ts"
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
import { activeProfileOf, Group, Page, Row, Segmented, Switch } from "./settings/parts.ts"
import { ExtensionsSettings } from "./settings/Extensions.ts"
import { GeneralSettings } from "./settings/General.ts"
import { ProfilesSettings } from "./settings/Profiles.ts"
import { ShortcutsSettings, stopListening } from "./settings/Shortcuts.ts"
import { DRAFT_PAGES, DraftPage, forward, PutBack, SheetSignal, signalsLayer } from "./settings/signals.ts"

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

/** What of browsing a switch in Settings ▸ Privacy forgets. */
const ClearKind = Schema.Literals(["history", "cookies", "cache", "downloads"])
type ClearKind = typeof ClearKind.Type

/** Where clearing is: choosing what to clear, asked to confirm it, or done until the choice changes. */
const ClearStep = Schema.Literals(["Choosing", "Confirming", "Cleared"])

const SettingsMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	ClickedSection: { section: SettingsSection },
	PressedSectionKey: { key: Schema.String },
	ClickedUsageSharing: { enabled: Schema.Boolean },
	ClickedContentBlocking: { enabled: Schema.Boolean },
	ClickedBlockingList: { id: Schema.String, enabled: Schema.Boolean },
	ClickedUpdateBlockingLists: {},
	ClickedPrivacyPolicy: {},
	ClickedClearRange: { range: ClearRange },
	ClickedClearKind: { kind: ClearKind },
	ClickedClear: {},
	ClickedConfirmClear: {},
	ClickedCancelClear: {},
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
	/** What Clear Browsing Data will forget, chosen before it is confirmed. */
	clearing: BrowsingData,
	clearStep: ClearStep,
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

// The sections.
/** What each switch under Clear Browsing Data forgets, and what clearing it costs. */
const CLEAR_KINDS: ReadonlyArray<{
	readonly kind: ClearKind
	readonly label: string
	readonly detail: (range: ClearRange) => string
}> = [
	{
		kind: "history",
		label: "Browsing history",
		detail: (range) =>
			range === "AllTime"
				? "Pages visited, closed tabs, and each tab's Back and Forward."
				: "Pages you last visited during this period.",
	},
	{
		kind: "cookies",
		label: "Cookies and site data",
		detail: () =>
			"Clears all cookies and site data, regardless of time range. Signs you out of most sites.",
	},
	{
		kind: "cache",
		label: "Cached images and files",
		detail: () => "Clears the entire cache. Sites may load more slowly at first.",
	},
	{
		kind: "downloads",
		label: "Downloads list",
		detail: () => "Removes entries from the list. Your files stay on disk.",
	},
]

/** Whether anything is chosen to clear. */
const clearsAnything = (data: BrowsingData) => data.history || data.cookies || data.cache || data.downloads

/** What the confirmation names: the chosen kinds, in words. */
export const clearSummary = (data: BrowsingData): string => {
	const kinds = CLEAR_KINDS.filter(({ kind }) => data[kind]).map(({ label }) => label.toLowerCase())
	const listed =
		kinds.length <= 1 ? (kinds[0] ?? "") : `${kinds.slice(0, -1).join(", ")} and ${kinds.at(-1) ?? ""}`
	const range =
		data.range === "AllTime" ? "from all time" : `from the ${clearRangeLabel(data.range).toLowerCase()}`
	return data.range === "Today" ? `Clear ${listed} from today?` : `Clear ${listed} ${range}?`
}

/**
 * Settings ▸ Privacy's Clear Browsing Data: for the active profile, a time range and what to forget, then
 * Clear, which asks once more before the shell forgets it (`ClearBrowsingData`).
 */
const BrowsingDataGroup = (h: H, browser: BrowserState, model: SettingsModel) => {
	const profile = activeProfileOf(browser)
	const { clearing } = model
	const foot =
		model.clearStep === "Confirming"
			? h.div
					.class("settings-group-foot", "settings-clear-foot")
					.children(
						h.span
							.class("settings-row-detail")
							.attr("role", "status")
							.children(clearSummary(clearing)),
						h.span
							.class("settings-confirm")
							.children(
								h.button
									.class("settings-button", "danger")
									.on("click", SettingsMessage.ClickedConfirmClear())
									.children("Clear"),
								h.button
									.class("settings-button", "quiet")
									.on("click", SettingsMessage.ClickedCancelClear())
									.children("Cancel"),
							),
					)
			: h.div
					.class("settings-group-foot", "settings-clear-foot")
					.children(
						model.clearStep === "Cleared" &&
							h.span
								.class("settings-status")
								.attr("role", "status")
								.children(Icon(h, "check"), "Cleared"),
						h.button
							.class("settings-button", "destructive")
							.disabled(!clearsAnything(clearing))
							.on("click", SettingsMessage.ClickedClear())
							.children("Clear browsing data…"),
					)
	return h.section.class("settings-group").children(
		h.h3.class("settings-group-title").children("Clear browsing data"),
		h.p
			.class("settings-intro")
			.children(`Only data in ${profile?.name ?? "this profile"} will be cleared.`),
		h.div.class("settings-card").children(
			Row(
				h,
				"Time range",
				null,
				Segmented(
					h,
					"Time range",
					CLEAR_RANGES.map((range) => ({ value: range, label: clearRangeLabel(range) })),
					clearing.range,
					(range) => SettingsMessage.ClickedClearRange({ range }),
				),
			),
			...CLEAR_KINDS.map(({ kind, label, detail }) =>
				Row(
					h,
					label,
					detail(clearing.range),
					Switch(h, label, clearing[kind], SettingsMessage.ClickedClearKind({ kind })),
				),
			),
		),
		foot,
	)
}

const numberFormat = new Intl.NumberFormat("en-US")

/** What a downloaded list's row says of it. */
const blockingListDetail = (list: BlockingSubscription, updating: boolean): string =>
	!list.enabled
		? "Off. Downloaded from its publisher when turned on."
		: list.failed
			? list.rules === null
				? "Could not be downloaded. Bark tries again later."
				: `${numberFormat.format(list.rules)} rules. The last update failed, so Bark uses the copy it has.`
			: list.rules === null
				? updating
					? "Downloading…"
					: "Waiting to download."
				: `${numberFormat.format(list.rules)} rules.`

/**
 * Bark's own ad and tracker blocking: on or off for every site, and the larger lists it downloads, which
 * are on only when chosen here.
 */
const BlockingGroup = (h: H, browser: BrowserState) => {
	const { contentBlocking: blocking } = browser
	const anyList = blocking.subscriptions.some((list) => list.enabled)
	return Group(h, "Ads and trackers", [
		Row(
			h,
			"Block ads and trackers",
			blocking.enabled
				? `Blocks requests to ad and tracker domains on every site, with ${numberFormat.format(blocking.rules)} rules. Pause it for a site in its site controls.`
				: "Pages load everything they ask for.",
			Switch(
				h,
				"Block ads and trackers",
				blocking.enabled,
				SettingsMessage.ClickedContentBlocking({ enabled: !blocking.enabled }),
			),
		),
		...(blocking.enabled
			? [
					...blocking.subscriptions.map((list) =>
						Row(
							h,
							list.name,
							blockingListDetail(list, blocking.updating),
							Switch(
								h,
								list.name,
								list.enabled,
								SettingsMessage.ClickedBlockingList({ id: list.id, enabled: !list.enabled }),
							),
						),
					),
					Row(
						h,
						"Update lists",
						"Bark downloads the lists you turn on again when they are a day old at launch, or a week old while it runs.",
						h.button
							.class("settings-button")
							.attr("type", "button")
							.disabled(!anyList || blocking.updating)
							.on("click", SettingsMessage.ClickedUpdateBlockingLists())
							.children(blocking.updating ? "Updating…" : "Update Now"),
					),
				]
			: []),
	])
}

/** Whether usage is shared, and the policy that says what that means. */
const UsageGroup = (h: H, browser: BrowserState) =>
	Group(h, "Usage data", [
		Row(
			h,
			"Share anonymous usage",
			"Bark reports feature use, tab counts and errors under a random ID. Reports exclude page addresses, file paths and what you type. When off, Bark only sends a daily open count with a new random ID.",
			Switch(
				h,
				"Share anonymous usage",
				browser.usageSharing,
				SettingsMessage.ClickedUsageSharing({ enabled: !browser.usageSharing }),
			),
		),
		Row(
			h,
			"Privacy policy",
			"See what Bark shares and what stays on this computer.",
			h.button
				.class("settings-button")
				.attr("type", "button")
				.on("click", SettingsMessage.ClickedPrivacyPolicy())
				.children("Read"),
		),
	])

const Privacy = (h: H, browser: BrowserState, model: SettingsModel) => [
	BlockingGroup(h, browser),
	UsageGroup(h, browser),
	BrowsingDataGroup(h, browser, model),
]

/**
 * The section shown. A page with nothing of its own to keep is a component of its own, with its own messages; the
 * others are drawn here, as they share the drafts the sheet saves or puts back as it opens and closes. Each page
 * starts at the top: a page of the sheet's is keyed by its section, and a component's is its own element.
 */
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

const Content = (h: H, browser: BrowserState, model: SettingsModel) => {
	const page = Page(h).key(model.section)
	return Match.value(model.section).pipe(
		Match.when("General", () => h.keepAlive((s) => GeneralSettings(s, draftPage("General", browser)))),
		Match.when("Appearance", () => AppearanceSettings(h, { props: browser })),
		Match.when("Profiles", () => h.keepAlive((s) => ProfilesSettings(s, draftPage("Profiles", browser)))),
		Match.when("Extensions", () =>
			h.keepAlive((s) => ExtensionsSettings(s, draftPage("Extensions", browser))),
		),
		Match.when("Privacy", () => page.children(Privacy(h, browser, model))),
		// What is typed in its search is kept while another section is shown, and from one opening to the next.
		Match.when("Shortcuts", () =>
			h.keepAlive((s) => ShortcutsSettings(s, { key: "shortcuts", props: browser })),
		),
		Match.when("Agents", () => AgentsSettings(h, { props: browser })),
		Match.when("About", () => AboutSettings(h, { props: browser })),
		Match.exhaustive,
	)
}

/** The profile's theme carries through from the sidebar to the settings navigation. */
const Nav = (h: H, browser: BrowserState, section: SettingsSection) => {
	const profile = activeProfileOf(browser)
	const sections = sectionsOf(browser)
	const at = sections.findIndex((each) => each.section === section)
	return h.nav
		.class("settings-nav")
		.attr("aria-label", "Settings")
		.children(
			h.div
				.class("settings-nav-head")
				.children(
					h.span
						.class("settings-nav-mark")
						.children(h.span.class("mark").attr("aria-hidden", "true")),
					h.h2.class("settings-title").children("Settings"),
				),
			h.div
				.class("settings-sections")
				.attrs({ role: "tablist", "aria-orientation": "vertical", "aria-label": "Settings" })
				.children(
					// The web slides it with `--at` on the list. A renderer with no CSS reads the row here.
					h.span
						.class("settings-nav-indicator")
						.attrs({ "aria-hidden": "true", "data-at": String(at) }),
					sections.map((each) =>
						h.button
							.ref(SectionTab.at(each.section))
							.class("settings-section", each.section === section && "selected")
							.attrs({
								role: "tab",
								"aria-label": each.section,
								title: each.section,
								id: `settings-tab-${each.section}`,
								"aria-selected": String(each.section === section),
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
									.class("settings-tile", `tile-${each.tint}`)
									.children(Icon(h, each.glyph)),
								h.span.class("settings-section-name").children(each.section),
							),
					),
				),
			profile === undefined
				? null
				: h.button
						.class("settings-nav-profile")
						.attrs({
							title: `Profiles · ${profile.name}`,
							"aria-label": `Profiles, current profile ${profile.name}`,
						})
						.on("click", SettingsMessage.ClickedSection({ section: "Profiles" }))
						.children(
							h.span.class("settings-nav-profile-icon").children(ProfileMark(h, profile)),
							h.span.class("settings-section-name").children(profile.name),
						),
		)
}

export const SettingsNoDeps = SettingsDef.make({
	init: () => ({
		browser: null,
		leaving: null,
		section: "General" as const,
		clearing: DEFAULT_BROWSING_DATA,
		clearStep: "Choosing" as const,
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
					clearStep: "Choosing",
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
		ClickedUsageSharing: ($, { enabled }) =>
			$.run(send(ShellCommand.cases.SetUsageSharing.make({ enabled }))),
		ClickedPrivacyPolicy: ($) => $.run(send(ShellCommand.cases.ShowPrivacyPolicy.make({}))),
		ClickedContentBlocking: ($, { enabled }) =>
			$.run(send(ShellCommand.cases.SetContentBlocking.make({ enabled }))),
		ClickedBlockingList: ($, { id, enabled }) =>
			$.run(send(ShellCommand.cases.SetBlockingList.make({ id, enabled }))),
		ClickedUpdateBlockingLists: ($) => $.run(send(ShellCommand.cases.UpdateBlockingLists.make({}))),
		ClickedClearRange: ($, { range }) =>
			$.evolve({ clearing: { ...$.model.clearing, range }, clearStep: "Choosing" }),
		ClickedClearKind: ($, { kind }) =>
			$.evolve({
				clearing: { ...$.model.clearing, [kind]: !$.model.clearing[kind] },
				clearStep: "Choosing",
			}),
		ClickedClear: ($) =>
			clearsAnything($.model.clearing) ? $.evolve({ clearStep: "Confirming" }) : $.model,
		ClickedConfirmClear: ($) =>
			$.model.clearStep !== "Confirming"
				? $.model
				: $.evolve({ clearStep: "Cleared" }).run(
						send(ShellCommand.cases.ClearBrowsingData.make({ data: $.model.clearing })),
					),
		ClickedCancelClear: ($) => $.evolve({ clearStep: "Choosing" }),
		ChangedPutBack: ($, { page, putBack }) =>
			$.evolve({ putBack: { ...$.model.putBack, [page]: putBack } }),
		PressedEscape: ($) => {
			// A page that keeps its own drafts puts one back, in the order Escape always has: a name being
			// typed in Profiles, then what Extensions holds, then clearing asked to confirm, then General's.
			const page = escapedPage($.model)
			const forwarded =
				page === null ? $.model : $.run(forward(SheetSignal.cases.PressedEscape.make({ page })))
			if (page === "Profiles" || page === "Extensions") return forwarded
			if ($.model.clearStep === "Confirming") return $.evolve({ clearStep: "Choosing" })
			if (page !== null) return forwarded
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
		if (browser === null) return h.div.class(NativeClass.paletteLayer, "settings-layer")
		return h.div
			.class(NativeClass.paletteLayer, "settings-layer", open ? "open" : NativeClass.leaving)
			.children(
				h.div.class(NativeClass.paletteBackdrop).on("pointerdown", SettingsMessage.PressedOutside()),
				h.div
					.class(NativeClass.palette, NativeClass.settings)
					.attrs({ role: "dialog", "aria-modal": "true", "aria-label": "Settings" })
					.attr("inert", open ? undefined : "")
					.children(
						Nav(h, browser, model.section),
						h.div
							.class("settings-panel")
							.attrs({
								id: "settings-panel",
								role: "tabpanel",
								"aria-labelledby": `settings-tab-${model.section}`,
							})
							.children(
								h.div
									.class("settings-panel-head")
									.children(
										h.h2.class("settings-panel-title").children(model.section),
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
