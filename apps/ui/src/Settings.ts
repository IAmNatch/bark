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
	ActionId,
	ModSurface,
	hasModSurface,
	actionAvailable,
	actionOf,
	actionTitle,
	APP_ICONS,
	AppIcon,
	AddressBarPlace,
	type BlockingSubscription,
	ARCHIVE_AFTER,
	MEMORY_SAVER,
	MemorySaver,
	memorySaverDescription,
	memorySaverLabel,
	ArchiveAfter,
	archiveAfterLabel,
	LITTLE_ARC_ARCHIVE_AFTER,
	LittleArcArchiveAfter,
	littleArcArchiveAfterLabel,
	BrowserState,
	hasOverlay,
	BrowsingData,
	CLEAR_RANGES,
	ClearRange,
	clearRangeLabel,
	DEFAULT_BROWSING_DATA,
	DEFAULT_PROFILE_ID,
	drawsOwnButtons,
	type Extension,
	ExtensionInstall,
	extensionIdOf,
	MIN_WINDOW_OPACITY,
	type ModManifest,
	boostHostOf,
	ONE_PASSWORD_MOD,
	providerControl,
	parseMod,
	modProblem,
	modeOf,
	type Profile,
	ProfileId,
	isSearchTemplate,
	addedSiteSearch,
	keptLinkRouteText,
	LinkDestination,
	type LinkRoute,
	LinkRouteMatch,
	linkRouteMatchLabel,
	MAX_LINK_ROUTES,
	keptSiteSearch,
	MAX_SITE_SEARCHES,
	searchEngineLabel,
	suggestsSearches,
	takesWords,
	SEARCH_ENGINES,
	SearchEngine,
	SettingsSection,
	ShellCommand,
	supports,
	type Theme,
	ThemeId,
	ThemeMode,
	updateBusy,
	type UpdateState,
	UpdateStatus,
	pickableThemes,
	priorityOf,
	SHORTCUT_PRIORITIES,
	shortcutChanged,
	shortcutOf,
	ShortcutPriority,
	shortcutPriorityDescription,
	shortcutPriorityLabel,
} from "@bark/protocol"
import { Component, Subscription, UiSchema, type View } from "@effect/ui"
import { Html, HtmlCommand, HtmlSubscription } from "@effect/ui/html"
import { listingFor, searchStore, storeManifest } from "./mods/store.ts"
import { Layer, Match, Result, Schema, Stream } from "effect"
import { type Glyph, Icon, ProfileMark } from "./Icon.ts"
import { isMac, shortcutText } from "./keys.ts"
import { runAction, send, SendShellCommand } from "./SendShellCommand.ts"
import { RadioButton, SheetClose, Shortcut } from "./SheetControls.ts"
import { SyncSettings } from "./SyncSettings.ts"
import { shortcutMatches } from "./shortcut-list.ts"
import { ShellBridge } from "./ShellBridge.ts"
import { firstGlyph } from "./tabs.ts"
import { shownTheme } from "./theme.ts"
import {
	closeOverlay,
	finishExit,
	PALETTE_EXIT_MS,
	silent,
	WaitForExit,
	waitForExit,
} from "./overlay-exit.ts"
import { NativeClass } from "./rune/native-contract.ts"
import { AboutSettings } from "./settings/About.ts"
import { AgentsSettings } from "./settings/Agents.ts"
import { AppearanceSettings } from "./settings/Appearance.ts"
import {
	ActionButton as ActionButtonOf,
	activeProfileOf,
	Group,
	Page,
	Row,
	Segmented,
	Switch,
} from "./settings/parts.ts"
import { ShortcutsSettings, stopListening } from "./settings/Shortcuts.ts"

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

/** Where the Chrome Web Store's extensions begin, which Settings opens in a new tab. */
const WEB_STORE_URL = "https://chromewebstore.google.com/category/extensions"

/** A few extensions many people want, to install in one click. Their ids are the Web Store's. */
const UBLOCK_LITE = "ddkjiahejlhfcafbddmgiahcphecmpfh"
const POPULAR_EXTENSIONS: ReadonlyArray<{
	readonly id: string
	readonly name: string
	readonly blurb: string
	readonly tint: string
}> = [
	{
		id: UBLOCK_LITE,
		name: "uBlock Origin Lite",
		blurb: "Blocks ads and trackers",
		tint: "red",
	},
	{
		id: "aeblfdkhhhdcdjpifhhbdiojplfjncoa",
		name: "1Password",
		blurb: "Passwords and passkeys",
		tint: "blue",
	},
	{
		id: "nngceckbapebfimnlniiiahkandclblb",
		name: "Bitwarden",
		blurb: "Open-source passwords",
		tint: "indigo",
	},
	{
		id: "eimadpbcbfnmbkopoojfekhnkhdbieeh",
		name: "Dark Reader",
		blurb: "Dark mode for every site",
		tint: "graphite",
	},
	{
		id: "kbfnbcaeplbcioakkpcpgfkobkghlhen",
		name: "Grammarly",
		blurb: "Writing help everywhere",
		tint: "green",
	},
	{
		id: "fmkadmapgofadopljbjfkapdkoienihi",
		name: "React Developer Tools",
		blurb: "Inspect React apps",
		tint: "cyan",
	},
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

const NameDraft = Schema.Struct({ id: ProfileId, name: Schema.String })

/** What of browsing a switch in Settings ▸ Privacy forgets. */
const ClearKind = Schema.Literals(["history", "cookies", "cache", "downloads"])
type ClearKind = typeof ClearKind.Type

/** Where clearing is: choosing what to clear, asked to confirm it, or done until the choice changes. */
const ClearStep = Schema.Literals(["Choosing", "Confirming", "Cleared"])

/** The search engine's choices, the presets and then the user's own. */
const ENGINE_CHOICES: ReadonlyArray<{ readonly name: SearchEngine["_tag"]; readonly label: string }> = [
	...SEARCH_ENGINES.map(({ name, label }) => ({ name, label })),
	{ name: "Custom", label: "Custom…" },
]
const isEngineName = Schema.is(Schema.Literals(ENGINE_CHOICES.map(({ name }) => name)))

const ExtensionPage = Schema.Literals(["Store", "Library", "Chrome"])
const storeDefaults = {
	extensionPage: "Store" as const,
	storeQuery: "",
	listing: null,
	modHost: "",
	modDraft: null,
}

const SettingsMessage = UiSchema.TaggedEnum({
	ChangedBrowserState: { state: BrowserState },
	ClickedSection: { section: SettingsSection },
	PressedSectionKey: { key: Schema.String },
	ClickedAction: { id: ActionId },
	ClickedAddressBar: { place: AddressBarPlace },
	ClickedArchiveAfter: { after: ArchiveAfter },
	ClickedLittleArcArchiveAfter: { after: LittleArcArchiveAfter },
	ClickedMemorySaver: { mode: MemorySaver },
	ClickedProfile: { id: ProfileId },
	ClickedProfileMore: { id: ProfileId, x: Schema.Finite, y: Schema.Finite },
	UpdatedProfileName: { id: ProfileId, value: Schema.String },
	PressedProfileNameEnter: {},
	BlurredProfileName: {},
	ChangedExtensionPage: { page: ExtensionPage },
	SearchedMods: { value: Schema.String },
	ViewedListing: { id: Schema.NullOr(Schema.String) },
	ChangedModHost: { value: Schema.String },
	InstalledListing: { profile: ProfileId, id: Schema.String },
	EditedMod: { value: Schema.NullOr(Schema.String) },
	ClickedSaveMod: {},
	ClickedProvider: { profile: ProfileId, id: Schema.String, action: Schema.Literals(["Install", "Open"]) },
	ToggledSurface: { profile: ProfileId, id: Schema.String, surface: ModSurface, visible: Schema.Boolean },
	ToggledMod: { profile: ProfileId, id: Schema.String, enabled: Schema.Boolean },
	RemovedMod: { profile: ProfileId, id: Schema.String },
	ClickedExtensionPin: { id: Schema.String },
	UpdatedExtensionInput: { value: Schema.String },
	PressedExtensionInputEnter: {},
	ClickedInstallTyped: {},
	ClickedInstallPopular: { id: Schema.String },
	ClickedWebStore: {},
	ClickedRemoveExtension: { id: Schema.String },
	ClickedConfirmRemove: { id: Schema.String },
	ClickedCancelRemove: {},
	ClickedUsageSharing: { enabled: Schema.Boolean },
	ClickedContentBlocking: { enabled: Schema.Boolean },
	ClickedBlockingList: { id: Schema.String, enabled: Schema.Boolean },
	ClickedUpdateBlockingLists: {},
	ClickedPrivacyPolicy: {},
	ClickedConfirmQuit: { confirm: Schema.Boolean },
	ClickedWindowButtonsShown: { shown: Schema.Boolean },
	ChangedSearchEngine: { name: Schema.String },
	UpdatedSearchTemplate: { value: Schema.String },
	UpdatedKeywordDraft: { field: Schema.Literals(["name", "keyword", "template"]), value: Schema.String },
	ClickedAddKeyword: {},
	UpdatedRouteText: { value: Schema.String },
	ClickedRouteMatch: { match: LinkRouteMatch },
	ClickedRouteDestination: { to: Schema.String },
	/** `to`: where the route opens, as the row shows it: a profile picked and since gone is the most recent. */
	ClickedAddRoute: { to: Schema.String },
	ClickedRemoveRoute: { id: Schema.String },
	ClickedMoveRoute: { id: Schema.String, up: Schema.Boolean },
	ClickedLinkFallback: { to: Schema.String },
	ClickedSearchSuggestions: { on: Schema.Boolean },
	ClickedRemoveKeyword: { keyword: Schema.String },
	ClickedSaveSearchTemplate: {},
	ClickedClearRange: { range: ClearRange },
	ClickedClearKind: { kind: ClearKind },
	ClickedClear: {},
	ClickedConfirmClear: {},
	ClickedCancelClear: {},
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
	/** A profile's name as it is being typed, saved on Enter or when the field is left. */
	nameDraft: Schema.NullOr(NameDraft),
	/** What is typed or pasted in the field that installs an extension by its link or id. */
	extensionInput: Schema.String,
	extensionPage: ExtensionPage,
	storeQuery: Schema.String,
	listing: Schema.NullOr(Schema.String),
	modHost: Schema.String,
	modDraft: Schema.NullOr(Schema.String),
	/** The extension whose Remove was clicked once, which asks to be clicked again. */
	removing: Schema.NullOr(Schema.String),
	/** A custom search's template as it is being typed, saved with Return or Save; `null` while not. */
	searchDraft: Schema.NullOr(Schema.String),
	/** A site search or shortcut being added, by its name, keyword and address. */
	keywordDraft: Schema.Struct({ name: Schema.String, keyword: Schema.String, template: Schema.String }),
	/**
	 * An Air Traffic Control route being added: how it matches, its text, and where it sends a link (`to`:
	 * `MostRecent`, `LittleArc` or a profile's id).
	 */
	routeDraft: Schema.Struct({ match: LinkRouteMatch, text: Schema.String, to: Schema.String }),
	/** What Clear Browsing Data will forget, chosen before it is confirmed. */
	clearing: BrowsingData,
	clearStep: ClearStep,
})
type SettingsModel = typeof SettingsModel.Type

const SettingsDef = Html.component({ name: "Settings", model: SettingsModel, message: SettingsMessage })

type H = Component.Helper<typeof SettingsDef>
type Child = View.Input<typeof SettingsMessage.Type>

const SectionTab = Html.ref("Settings.section", "button")

const isOpen = (browser: BrowserState | null) => hasOverlay(browser, "Settings")

/** The section the shell opened the sheet on, or `null` for the one it last showed. */
const askedSection = (browser: BrowserState | null): SettingsSection | null =>
	isOpen(browser) ? browser.overlay.section : null

/** The state it draws: the browser's while it is open, and the one it closed on while it fades. */
const shownOf = (model: SettingsModel) => (isOpen(model.browser) ? model.browser : model.leaving)

/** The command that saves the typed name, if one was typed; the shell ignores a blank one. */
const saveName = (model: SettingsModel) =>
	model.nameDraft === null
		? null
		: send(ShellCommand.cases.RenameProfile.make({ id: model.nameDraft.id, name: model.nameDraft.name }))

/** A button that runs one of the browser's actions, dimmed while the action can do nothing. */
const ActionButton = (h: H, browser: BrowserState, id: ActionId, label?: string, primary = false) =>
	ActionButtonOf(h, browser, id, (id) => SettingsMessage.ClickedAction({ id }), label, primary)

// The sections.

/** The custom template shown: the one being typed, else the one saved, else none yet. */
const customTemplateOf = (browser: BrowserState, model: SettingsModel) =>
	model.searchDraft ??
	(SearchEngine.guards.Custom(browser.searchEngine) ? browser.searchEngine.template : "")

/** The command that saves the typed template as the search engine, when it can search. */
const saveTemplate = (model: SettingsModel) =>
	model.searchDraft === null || !isSearchTemplate(model.searchDraft)
		? null
		: send(
				ShellCommand.cases.SetSearchEngine.make({
					engine: SearchEngine.cases.Custom.make({ template: model.searchDraft.trim() }),
				}),
			)

/** Where the address field and the palette search what is not an address, and a template of one's own. */
const SearchRows = (h: H, browser: BrowserState, model: SettingsModel) => {
	const chosen = model.searchDraft === null ? browser.searchEngine._tag : "Custom"
	const template = customTemplateOf(browser, model)
	const valid = isSearchTemplate(template)
	const saved =
		SearchEngine.guards.Custom(browser.searchEngine) && browser.searchEngine.template === template.trim()
	return [
		Row(
			h,
			"Search engine",
			"Used in the address bar and command palette.",
			h.select
				.class("settings-select")
				.attr("aria-label", "Search engine")
				.value(chosen)
				.on("change", ({ value }) => SettingsMessage.ChangedSearchEngine({ name: value }))
				.children(
					ENGINE_CHOICES.map(({ name, label }) =>
						h.option
							.attr("value", name)
							.selected(name === chosen)
							.children(label),
					),
				),
		),
		chosen === "Custom" &&
			h.div.class("settings-row", "settings-search-template").children(
				h.label.class("settings-store-field").children(
					Icon(h, "search"),
					h.input
						.attrs({
							type: "text",
							"aria-label": "Custom search address",
							placeholder: "https://example.com/search?q=%s",
							spellcheck: "false",
							autocomplete: "off",
						})
						.value(template)
						.on("input", ({ value }) => SettingsMessage.UpdatedSearchTemplate({ value }))
						.on("keydown", ({ key, composing }) =>
							key === "Enter" && !composing
								? SettingsMessage.ClickedSaveSearchTemplate()
								: undefined,
						),
					h.button
						.class("settings-button", NativeClass.primary)
						.disabled(!valid || saved)
						.on("click", SettingsMessage.ClickedSaveSearchTemplate())
						.children(saved ? "Saved" : "Save"),
				),
				template.trim() !== "" &&
					!valid &&
					h.p
						.class("settings-store-note", "tone-error")
						.attr("role", "status")
						.children("Use an http or https address with %s where the search goes."),
			),
	]
}

const EMPTY_KEYWORD = { name: "", keyword: "", template: "" }

const EMPTY_ROUTE = { match: "Contains" as const, text: "", to: "MostRecent" }

/** A route's destination as the draft names it: `MostRecent`, `LittleArc`, or a profile's id. */
const destinationOf = (to: string): LinkDestination =>
	to === "MostRecent"
		? LinkDestination.cases.MostRecent.make({})
		: to === "LittleArc"
			? LinkDestination.cases.LittleArc.make({})
			: LinkDestination.cases.Profile.make({ id: ProfileId.make(to) })

/** The profiles a route can send links to: every one but Private, which a route never opens. */
const routeProfiles = (browser: BrowserState) => browser.profiles.filter((each) => !each.private)

/** Where a route sends links, in words: a profile gone is the most recent one, as the shell routes it. */
const destinationName = (browser: BrowserState, destination: LinkDestination) =>
	Match.value(destination).pipe(
		Match.tagsExhaustive({
			MostRecent: () => "Most recent profile",
			LittleArc: () => "Little Arc",
			Profile: ({ id }) =>
				routeProfiles(browser).find((each) => each.id === id)?.name ?? "Most recent profile",
		}),
	)

/**
 * Air Traffic Control, as in Arc: where links from other apps open by default, the routes that send some
 * elsewhere by their address, checked from the top, and a row that adds one at the bottom.
 */
const LinkRows = (h: H, browser: BrowserState, model: SettingsModel): Array<Child> => {
	const { routes, fallback } = browser.linkRouting
	const draft = model.routeDraft
	// A profile picked in the draft and since deleted, or made Private, is no choice.
	const to =
		draft.to === "MostRecent" ||
		draft.to === "LittleArc" ||
		routeProfiles(browser).some((each) => each.id === draft.to)
			? draft.to
			: "MostRecent"
	const full = routes.length >= MAX_LINK_ROUTES
	const destinations: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
		{ value: "MostRecent", label: "Most recent" },
		...routeProfiles(browser).map((each) => ({ value: each.id, label: each.name })),
		{ value: "LittleArc", label: "Little Arc" },
	]
	// Keyed by route, so a row moved up or down keeps the button that moved it focused.
	const routeRow = (route: LinkRoute, index: number) =>
		Row(
			h,
			`${linkRouteMatchLabel(route.match)} “${route.text}”`,
			`Opens in ${destinationName(browser, route.destination)}`,
			[
				h.button
					.class("settings-icon-button")
					.disabled(index === 0)
					.attrs({ "aria-label": `Move ${route.text} up`, title: "Move up" })
					.on("click", SettingsMessage.ClickedMoveRoute({ id: route.id, up: true }))
					.children(Icon(h, "chevron-up")),
				h.button
					.class("settings-icon-button")
					.disabled(index === routes.length - 1)
					.attrs({ "aria-label": `Move ${route.text} down`, title: "Move down" })
					.on("click", SettingsMessage.ClickedMoveRoute({ id: route.id, up: false }))
					.children(Icon(h, "chevron-down")),
				h.button
					.class("settings-button")
					.attr("aria-label", `Remove ${route.text}`)
					.on("click", SettingsMessage.ClickedRemoveRoute({ id: route.id }))
					.children("Remove"),
			],
		).key(`route-${route.id}`)
	return [
		Row(
			h,
			"Links from other apps open in",
			"Unless a route below says otherwise.",
			Segmented(
				h,
				"Links from other apps open in",
				[
					{ value: "LittleArc", label: "Little Arc" },
					{ value: "MostRecent", label: "A new tab" },
				],
				fallback._tag === "LittleArc" ? "LittleArc" : "MostRecent",
				(to) => SettingsMessage.ClickedLinkFallback({ to }),
			),
		),
		...routes.map(routeRow),
		h.div.class("settings-row", "settings-search-template").children(
			Segmented(
				h,
				"New route matches",
				LinkRouteMatch.literals.map((match) => ({ value: match, label: linkRouteMatchLabel(match) })),
				draft.match,
				(match) => SettingsMessage.ClickedRouteMatch({ match }),
			),
			h.div.class("settings-store-field").children(
				Icon(h, "link"),
				h.input
					.attrs({
						type: "text",
						"aria-label": "New route address",
						placeholder: "meet.google.com",
						spellcheck: "false",
						autocomplete: "off",
					})
					.value(draft.text)
					.on("input", ({ value }) => SettingsMessage.UpdatedRouteText({ value }))
					.on("keydown", ({ key, composing }) =>
						key === "Enter" && !composing ? SettingsMessage.ClickedAddRoute({ to }) : undefined,
					),
				h.button
					.class("settings-button", NativeClass.primary)
					.disabled(full || keptLinkRouteText(draft.text) === null)
					.on("click", SettingsMessage.ClickedAddRoute({ to }))
					.children("Add Route"),
			),
			Segmented(h, "New route opens in", destinations, to, (value) =>
				SettingsMessage.ClickedRouteDestination({ to: value }),
			),
			h.p
				.class("settings-store-note", full && "tone-error")
				.attr("role", "status")
				.children(
					full
						? `There’s room for ${MAX_LINK_ROUTES} routes; remove one to add another.`
						: "Routes are checked from the top: the first that matches a link from another app, or an address typed in a new tab, says where it opens. A redirect on the way to a tab's first page is routed too; a Little Arc's is not.",
				),
		),
	]
}

/**
 * The keyword being added as it would be kept, or `null` while it cannot be (`keptSiteSearch`) or there is
 * no room for another (`MAX_SITE_SEARCHES`), which the shell would ignore.
 */
const draftedKeyword = (model: SettingsModel) => {
	const search = { ...model.keywordDraft, color: null }
	return addedSiteSearch(shownOf(model)?.siteSearches ?? [], search) === null
		? null
		: keptSiteSearch(search)
}

/**
 * The user's keywords, as Arc's and Chromium's site searches: each typed in the palette and Tab searches
 * its site, or, for an address without `%s`, typed out and Return opens it. Then a row adding one.
 */
const KeywordRows = (h: H, browser: BrowserState, model: SettingsModel): Array<Child> => {
	const draft = model.keywordDraft
	const kept = draftedKeyword(model)
	const field = (name: "name" | "keyword" | "template", label: string, placeholder: string) =>
		h.input
			.attrs({
				type: "text",
				"aria-label": label,
				placeholder,
				spellcheck: "false",
				autocomplete: "off",
			})
			.value(draft[name])
			.on("input", ({ value }) => SettingsMessage.UpdatedKeywordDraft({ field: name, value }))
			.on("keydown", ({ key, composing }) =>
				key === "Enter" && !composing ? SettingsMessage.ClickedAddKeyword() : undefined,
			)
	const replacing = kept !== null && browser.siteSearches.some((each) => each.keyword === kept.keyword)
	return [
		...browser.siteSearches.map((search) =>
			Row(
				h,
				`${search.keyword} — ${search.name}`,
				takesWords(search) ? `Searches ${search.template}` : `Opens ${search.template}`,
				h.button
					.class("settings-button")
					.attr("aria-label", `Remove ${search.keyword}`)
					.on("click", SettingsMessage.ClickedRemoveKeyword({ keyword: search.keyword }))
					.children("Remove"),
			),
		),
		h.div.class("settings-row", "settings-search-template").children(
			h.div.class("settings-store-field").children(
				Icon(h, "search"),
				field("keyword", "Keyword", "yt"),
				field("name", "Keyword name", "YouTube"),
				field("template", "Keyword address", "https://www.youtube.com/results?search_query=%s"),
				h.button
					.class("settings-button", NativeClass.primary)
					.disabled(kept === null)
					.on("click", SettingsMessage.ClickedAddKeyword())
					.children(replacing ? "Replace" : "Add"),
			),
			h.p
				.class("settings-store-note", draft.template.trim() !== "" && kept === null && "tone-error")
				.attr("role", "status")
				.children(
					draft.template.trim() !== "" && kept === null
						? keptSiteSearch({ ...draft, color: null }) !== null
							? `There’s room for ${MAX_SITE_SEARCHES} keywords; remove one to add another.`
							: "Use one word without / or % and an http or https address, with any %s after the site’s name."
						: "Type the keyword in the command bar and press Tab to search the site; an address without %s opens on Return.",
				),
		),
	]
}

/**
 * What the window buttons' row says, off macOS, where Bark draws them: where they are, or what to use in
 * their place. It applies at once; the window itself does not change.
 */
export const windowButtonsDetail = (browser: Pick<BrowserState, "windowButtons" | "addressBar">) =>
	browser.windowButtons === "Hidden"
		? Match.value(browser.addressBar).pipe(
				Match.when(
					"Unified",
					() =>
						"Hidden from the top bar: your window manager's keys move, resize and close the window.",
				),
				Match.when(
					"TopBar",
					() =>
						"Hidden, with the sidebar's top row: your window manager's keys move, resize and close the window.",
				),
				Match.when(
					"Sidebar",
					() => "Hidden: your window manager's keys move, resize and close the window.",
				),
				Match.exhaustive,
			)
		: `Minimize, maximize and close, ${
				browser.addressBar === "Unified" ? "at the right of the top bar" : "at the top of the sidebar"
			}. Turn off for a tiling window manager.`

/** Off macOS, the row that shows or hides the window's buttons; macOS keeps its traffic lights. */
const WindowButtonsRow = (h: H, browser: BrowserState) => {
	if (!drawsOwnButtons(browser.windowButtons)) return null
	const shown = browser.windowButtons === "Windows"
	return Row(
		h,
		"Show window buttons",
		windowButtonsDetail(browser),
		Switch(h, "Show window buttons", shown, SettingsMessage.ClickedWindowButtonsShown({ shown: !shown })),
	)
}

/** A small window in the active theme, with the address field in its actual position. */
const LayoutPreview = (h: H, place: AddressBarPlace) =>
	h.span
		.class("settings-window", `layout-${place}`)
		.attr("aria-hidden", "true")
		.children(
			h.span.class("settings-window-page"),
			h.span.class("settings-window-tabs"),
			h.span.class("settings-window-address"),
		)

const ADDRESS_PLACES: ReadonlyArray<{ readonly value: AddressBarPlace; readonly label: string }> = [
	{ value: "Unified", label: "Unified" },
	{ value: "TopBar", label: "Top" },
	{ value: "Sidebar", label: "Sidebar" },
]

const General = (h: H, browser: BrowserState, model: SettingsModel) => {
	const mac = isMac(browser)
	return [
		Group(h, null, [
			Row(
				h,
				"Default browser",
				browser.defaultBrowser
					? "Links from other apps open in Bark."
					: browser.defaultBrowserRoute === "Settings"
						? mac
							? "Choose an installed copy of Bark in Desktop & Dock."
							: browser.platform === "win32"
								? "Choose Bark for web links in Windows Settings."
								: "Choose Bark for web links in system settings."
						: "Open links from other apps in Bark.",
				browser.defaultBrowser
					? h.span.class("settings-status").children(Icon(h, "check"), "Bark")
					: ActionButton(h, browser, "MakeDefaultBrowser", "Make default", true),
			),
			browser.engineTrial &&
				Row(
					h,
					`Browser engine · ${browser.engineTrial.current}`,
					browser.engineTrial.origin === null
						? browser.engineTrial.sameWindow
							? "Open a web page outside the private profile to change its engine."
							: "Open a web page in the default profile to try another engine."
						: browser.engineTrial.sameWindow
							? "Reload this tab in the other engine. It brings this site's cookies with it."
							: "Open this page in a separate window. Sign-ins stay with each engine.",
					ActionButton(h, browser, "OpenInOtherEngine"),
				),
			browser.engineTrial &&
				actionAvailable("ToggleSiteEngine", browser) &&
				(browser.engineTrial.sameWindow
					? Row(
							h,
							"Open this site in WebKit",
							`Pages from ${browser.engineTrial.origin} open in WebKit, which plays protected video in full quality.`,
							Switch(
								h,
								"Open this site in WebKit",
								browser.engineTrial.siteEngine === "WebKit",
								SettingsMessage.ClickedAction({ id: "ToggleSiteEngine" }),
							),
						)
					: Row(
							h,
							"Use Chromium for this site",
							`Open addresses for ${browser.engineTrial.origin} from the command bar in Chromium until you close this window.`,
							Switch(
								h,
								"Use Chromium for this site",
								browser.engineTrial.siteEngine === "Chromium",
								SettingsMessage.ClickedAction({ id: "ToggleSiteEngine" }),
							),
						)),
			...SearchRows(h, browser, model),
			suggestsSearches(browser.searchEngine) &&
				Row(
					h,
					"Show search suggestions",
					`What you type in the command bar is sent to ${searchEngineLabel(browser.searchEngine)} as you type it.`,
					Switch(
						h,
						"Show search suggestions",
						browser.searchSuggestions === "On",
						SettingsMessage.ClickedSearchSuggestions({ on: browser.searchSuggestions !== "On" }),
					),
				),
		]),
		Group(h, "Site search keywords", KeywordRows(h, browser, model)),
		Group(h, "Layout", [
			Row(
				h,
				"Address bar",
				Match.value(browser.addressBar).pipe(
					Match.when("Unified", () => "Centred across the whole window."),
					Match.when("TopBar", () => "Above the page, in the page’s colour."),
					Match.when("Sidebar", () => "Above your tabs in the sidebar."),
					Match.exhaustive,
				),
				Segmented(
					h,
					"Address bar",
					drawsOwnButtons(browser.windowButtons)
						? ADDRESS_PLACES
						: ADDRESS_PLACES.filter(({ value }) => value !== "Unified"),
					browser.addressBar,
					(place) => SettingsMessage.ClickedAddressBar({ place }),
					(place) => LayoutPreview(h, place),
				),
			),
			Row(h, "Show sidebar", null, [
				Shortcut(h, "⌘S", mac),
				Switch(
					h,
					"Show sidebar",
					browser.sidebarVisible,
					SettingsMessage.ClickedAction({ id: "ToggleSidebar" }),
				),
			]),
			Row(h, "Sidebar width", "Drag the edge of the sidebar to resize it.", [
				h.span.class("settings-measure").children(`${browser.sidebarWidth} px`),
				ActionButton(h, browser, "ResetSidebarWidth", "Reset"),
			]),
			WindowButtonsRow(h, browser),
		]),
		// Air Traffic Control: the Private profile opens no links from other apps, nor routes what it types.
		activeProfileOf(browser)?.private === true
			? null
			: Group(h, "Air Traffic Control", LinkRows(h, browser, model)),
		Group(h, "Tabs and windows", [
			Row(
				h,
				"Archive inactive tabs after",
				"Applies to Today tabs in this profile.",
				Segmented(
					h,
					"Archive inactive tabs after",
					ARCHIVE_AFTER.map((after) => ({ value: after, label: archiveAfterLabel(after) })),
					browser.archive.after,
					(after) => SettingsMessage.ClickedArchiveAfter({ after }),
				),
			),
			// Not in a Private profile, which keeps nothing of its pages once they close.
			activeProfileOf(browser)?.private === true
				? null
				: Row(
						h,
						"Archive Little Arcs after",
						"A Little Arc left alone this long closes, its page kept in the Archive.",
						Segmented(
							h,
							"Archive Little Arcs after",
							LITTLE_ARC_ARCHIVE_AFTER.map((after) => ({
								value: after,
								label: littleArcArchiveAfterLabel(after),
							})),
							browser.archive.littleAfter,
							(after) => SettingsMessage.ClickedLittleArcArchiveAfter({ after }),
						),
					),
			Row(
				h,
				"Archive",
				"Find and reopen archived tabs.",
				ActionButton(h, browser, "ShowArchive", "Open Archive"),
			),
			Row(
				h,
				"Memory Saver",
				memorySaverDescription(browser.memorySaver),
				Segmented(
					h,
					"Memory Saver",
					MEMORY_SAVER.map((mode) => ({ value: mode, label: memorySaverLabel(mode) })),
					browser.memorySaver,
					(mode) => SettingsMessage.ClickedMemorySaver({ mode }),
				),
			),
			supports(browser, "QuitConfirmation") &&
				Row(h, "Ask before quitting", null, [
					Shortcut(h, "⌘Q", mac),
					Switch(
						h,
						"Ask before quitting",
						browser.confirmQuit,
						SettingsMessage.ClickedConfirmQuit({ confirm: !browser.confirmQuit }),
					),
				]),
		]),
		Group(h, "Import", [
			Row(
				h,
				"Bookmarks and history",
				"Import from Chrome, Edge, Brave, Vivaldi or Chromium. Bookmarks become pinned tabs.",
				ActionButton(h, browser, "ImportBookmarks", "Import…"),
			),
			Row(
				h,
				"Import from Arc",
				supports(browser, "Extensions")
					? "Bring over spaces, tabs, themes, extensions and sign-ins."
					: "Bring over spaces, tabs, themes and sign-ins.",
				ActionButton(h, browser, "ImportFromArc", "Import…"),
			),
		]),
	]
}

const ProfileRow = (h: H, profile: Profile, browser: BrowserState, draft: SettingsModel["nameDraft"]) => {
	const active = profile.id === browser.activeProfileId
	const theme = browser.themes.find((each) => each.id === profile.themeId)
	const name = draft !== null && draft.id === profile.id ? draft.name : profile.name
	return h.div.class("settings-row", "settings-profile", active && "active").children(
		h.span
			.class("settings-profile-icon")
			.attr("data-theme", profile.themeId)
			.children(ProfileMark(h, profile)),
		h.div.class("settings-row-text").children(
			h.input
				.class("settings-profile-name")
				.attrs({
					type: "text",
					"aria-label": `Name of ${profile.name}`,
					spellcheck: "false",
					autocomplete: "off",
				})
				// The Private profile is always called Private.
				.prop("readOnly", profile.private)
				.value(name)
				.on("input", ({ value }) => SettingsMessage.UpdatedProfileName({ id: profile.id, value }))
				// Escape is the sheet's (`PressedEscape`): taken here too, the same press would put the
				// name back and then, with no name left to put back, close the sheet.
				.on("keydown", ({ key, composing }) =>
					composing || key !== "Enter" ? undefined : SettingsMessage.PressedProfileNameEnter(),
				)
				.on("blur", SettingsMessage.BlurredProfileName()),
			h.span
				.class("settings-row-detail")
				.children(
					(profile.private
						? ["Cleared when you close this profile or quit Bark"]
						: [theme?.name ?? "", profile.id === DEFAULT_PROFILE_ID ? "Default profile" : ""]
					)
						.filter((part) => part !== "")
						.join(" · "),
				),
		),
		h.div.class("settings-row-control").children(
			active
				? h.span.class("settings-status").children(Icon(h, "check"), "Active")
				: h.button
						.class("settings-button")
						.on("click", SettingsMessage.ClickedProfile({ id: profile.id }))
						.children("Switch"),
			h.button
				.class("settings-icon-button")
				.attrs({
					"aria-label": `More for ${profile.name}`,
					title: profile.private ? "Close Private Profile" : "Icon, colour and delete",
				})
				.on("click", ({ x, y }) => SettingsMessage.ClickedProfileMore({ id: profile.id, x, y }))
				.children(Icon(h, "more")),
		),
	)
}

const Profiles = (h: H, browser: BrowserState, model: SettingsModel) => {
	const mac = isMac(browser)
	return [
		h.p
			.class("settings-intro")
			.children(
				`Each profile keeps its own tabs, history, sign-ins and extensions. Swipe the sidebar or press ${shortcutText("⌃1", mac)}–${shortcutText("⌃9", mac)} to switch.`,
			),
		Group(
			h,
			null,
			browser.profiles.map((profile) => ProfileRow(h, profile, browser, model.nameDraft)),
		),
		h.div
			.class("settings-group-foot")
			.children(ActionButton(h, browser, "NewProfile", "New profile", true)),
		browser.sync && SyncSettings(h, { key: browser.activeProfileId, props: browser.sync }),
	]
}

/** A tile with the extension's first letter, while Settings has no icon for it. */
const LetterTile = (h: H, name: string, tint: string) =>
	h.span
		.class("settings-tile", `tile-${tint}`, "settings-letter")
		.attr("aria-hidden", "true")
		.children(firstGlyph(name.trim()).toUpperCase())

/** The same tint for an extension every time: a popular one's own, else one picked from its id. */
const tintOf = (id: string) => {
	const popular = POPULAR_EXTENSIONS.find((each) => each.id === id)
	if (popular !== undefined) return popular.tint
	const tints = ["green", "blue", "pink", "orange", "indigo", "cyan", "red", "cedar"]
	const sum = [...id].reduce((total, char) => total + char.charCodeAt(0), 0)
	return tints[sum % tints.length] ?? "green"
}

const extensionEngines = {
	Available: "Chromium and WebKit",
	Unavailable: "Chromium only",
	Loading: "Starting in WebKit…",
	Failed: "Chromium only · WebKit failed to load",
} as const

const ExtensionRow = (h: H, extension: Extension, removing: string | null) =>
	h.div.class("settings-row", "settings-extension").children(
		LetterTile(h, extension.name, tintOf(extension.id)),
		h.div
			.class("settings-row-text")
			.children(
				h.span.class("settings-row-label").children(extension.name),
				h.span
					.class("settings-row-detail")
					.children(
						`Version ${extension.version}${extension.webKit ? " · " + extensionEngines[extension.webKit] : ""}`,
					),
			),
		h.div.class("settings-row-control").children(
			h.span.class("settings-row-detail").children("In address bar"),
			Switch(
				h,
				`Show ${extension.name} in the address bar`,
				extension.pinned,
				SettingsMessage.ClickedExtensionPin({ id: extension.id }),
			),
			removing === extension.id
				? h.span.class("settings-confirm").children(
						h.button
							.class("settings-button", "danger")
							.on("click", SettingsMessage.ClickedConfirmRemove({ id: extension.id }))
							.children("Remove"),
						h.button
							.class("settings-button", "quiet")
							.on("click", SettingsMessage.ClickedCancelRemove())
							.children("Keep"),
					)
				: h.button
						.class("settings-icon-button")
						.attrs({
							"aria-label": `Remove ${extension.name}`,
							title: `Remove ${extension.name}`,
						})
						.on("click", SettingsMessage.ClickedRemoveExtension({ id: extension.id }))
						.children(Icon(h, "close")),
		),
	)

/** What the field under the store's card says about what was typed, or how the install goes. */
const installNote = (browser: BrowserState, input: string): { text: string; tone: string } | null => {
	const install = browser.extensionInstall
	if (install !== null)
		return ExtensionInstall.match(install, {
			Installing: () => ({ text: "Installing from the Chrome Web Store…", tone: "busy" }),
			Failed: ({ message }) => ({ text: `Could not install it: ${message}`, tone: "error" }),
		})
	if (input.trim() === "") return null
	const id = extensionIdOf(input)
	if (id === null)
		return { text: "Paste a link to an extension's page in the Chrome Web Store.", tone: "error" }
	return browser.extensions.some((each) => each.id === id)
		? { text: "This extension is already installed.", tone: "done" }
		: { text: "Ready to install. Press Enter.", tone: "ready" }
}

const PopularCard = (h: H, browser: BrowserState, pick: (typeof POPULAR_EXTENSIONS)[number]) => {
	const installed = browser.extensions.some((each) => each.id === pick.id)
	const busy = ExtensionInstall.guards.Installing(browser.extensionInstall)
	const installing = busy && browser.extensionInstall.id === pick.id
	return h.li.class("settings-popular").children(
		LetterTile(h, pick.name, pick.tint),
		h.div
			.class("settings-row-text")
			.children(
				h.span.class("settings-row-label").children(pick.name),
				h.span.class("settings-row-detail").children(pick.blurb),
			),
		installed
			? h.span.class("settings-status").children(Icon(h, "check"), "Added")
			: h.button
					.class("settings-button")
					.disabled(busy)
					.attr("aria-label", `Install ${pick.name}`)
					.on("click", SettingsMessage.ClickedInstallPopular({ id: pick.id }))
					.children(installing ? "Adding…" : "Get"),
	)
}

const modDetails = (manifest: ModManifest, installed = false) => {
	if (manifest.provider)
		return "Adds a sidebar button and a palette command. The official extension handles sign-in and autofill."
	const source = manifest.sidebar?.source
	return [
		manifest.ui && "Runs isolated Effect UI JavaScript",
		manifest.ui?.state === "profile" && "Saves data in this profile across restarts and updates",
		!installed && manifest.ui?.toolbar && "Toolbar",
		!installed && manifest.ui?.newTab && "New Tab",
		manifest.ui?.commands?.some((entry) => entry.contextMenu) && "Page context menu",
		!installed && manifest.ui?.littleArc && "Little Arc",
		!installed && manifest.ui?.commands && "Palette and pop-out windows",
		!installed && manifest.ui?.sidebar && "Sidebar",
		manifest.sidebar?.widget && "Runs custom JavaScript in an isolated sidebar widget",
		source
			? `${source.url.split("/")[2]} every ${source.minutes} min`
			: manifest.sidebar && !manifest.ui?.sidebar && !manifest.sidebar.widget && "Sidebar",
		manifest.commands && "Command palette",
		manifest.content &&
			`${manifest.content.js ? "Runs JavaScript" : "Changes styles"} on ${manifest.content.host} and subdomains`,
	]
		.filter(Boolean)
		.join(" · ")
}

const ModEditor = (h: H, browser: BrowserState, draft: string) => {
	const result = parseMod(draft)
	const manifest = Result.isSuccess(result) ? result.success : null
	const problem = Result.isFailure(result)
		? result.failure.message.slice(0, 180)
		: modProblem(result.success)
	const replacing = browser.mods.find((mod) => mod.manifest.id === manifest?.id)
	return h.div.class("settings-card", "mod-editor").children(
		h.div
			.class("settings-row-control")
			.children(h.span.class("settings-row-text").children("Manifest JSON")),
		h.textarea
			.class("boost-code-field")
			.attrs({
				"aria-label": "Bark mod manifest",
				spellcheck: "false",
				autocomplete: "off",
				placeholder: "Paste a Bark mod manifest from your agent or write your own",
			})
			.value(draft)
			.on("input", ({ value }) => SettingsMessage.EditedMod({ value })),
		draft !== "" &&
			h.span
				.class("settings-row-detail", "settings-store-note", problem !== null && "tone-error")
				.attr("role", "status")
				.children(problem ?? (manifest && modDetails(manifest))),
		!problem &&
			replacing?.manifest.ui?.state === "profile" &&
			h.span
				.class("settings-row-detail")
				.children(
					manifest?.ui?.state === "profile"
						? "The replacement can read this mod’s saved data."
						: "Replacing this mod will clear its saved data.",
				),
		h.div.class("settings-row-control").children(
			h.button
				.class("settings-button", "quiet")
				.on("click", SettingsMessage.EditedMod({ value: null }))
				.children("Cancel"),
			h.button
				.class("settings-button", NativeClass.primary)
				.disabled(problem !== null)
				.on("click", SettingsMessage.ClickedSaveMod())
				.children(replacing ? `Replace ${manifest?.id}` : "Add mod"),
		),
	)
}

const surfaceNames = {
	sidebar: "Sidebar",
	toolbar: "Toolbar",
	littleArc: "Little Arc",
	newTab: "New Tab",
	commands: "Commands",
} satisfies Record<ModSurface, string>

const Mods = (h: H, browser: BrowserState, model: SettingsModel) => {
	const profile = browser.activeProfileId
	return h.section.class("settings-group", "mod-settings").children(
		h.h3.class("settings-group-title").children("Installed Bark mods"),
		browser.mods.length === 0 &&
			h.div.class("settings-empty", "mod-empty").children(
				Icon(h, "puzzle"),
				h.span.children("Add a mod to customize this profile."),
				h.button
					.class("settings-button")
					.on("click", SettingsMessage.ChangedExtensionPage({ page: "Store" }))
					.children("Browse Bark Store"),
			),
		h.div.class("settings-card").children(
			browser.mods.map((mod) => {
				const { manifest, enabled } = mod
				const control = providerControl(mod)
				const id = manifest.id
				const removing = model.removing === `mod:${id}`
				const listing = listingFor(id)
				return h.div.class("settings-row").children(
					listing
						? h.span
								.class("settings-tile", `tile-${listing.tint}`)
								.children(Icon(h, listing.glyph))
						: LetterTile(h, manifest.name, tintOf(id)),
					h.div.class("settings-row-text").children(
						h.span.class("settings-row-label").children(manifest.name),
						h.span
							.class("settings-row-detail")
							.children(
								manifest.provider
									? mod.providerVersion
										? `Extension ${mod.providerVersion} · Sidebar and palette`
										: "Requires the official browser extension"
									: modDetails(manifest, true),
							),
						(manifest.ui || manifest.commands) &&
							h.div.class("mod-surfaces").children(
								ModSurface.literals.map((surface) => {
									if (!hasModSurface(manifest, surface)) return null
									const visible = !mod.hidden?.includes(surface)
									return h.button
										.class("mod-surface")
										.attrs({
											"aria-pressed": String(visible),
											"aria-label": surfaceNames[surface] + " for " + manifest.name,
											title: (visible ? "Hide " : "Show ") + surfaceNames[surface],
										})
										.on(
											"click",
											SettingsMessage.ToggledSurface({
												profile,
												id,
												surface,
												visible: !visible,
											}),
										)
										.children(Icon(h, "check"), surfaceNames[surface])
								}),
							),
					),
					h.div.class("settings-row-control").children(
						removing
							? h.span
									.class("settings-confirm")
									.children(
										h.button
											.class("settings-button", "danger")
											.on("click", SettingsMessage.RemovedMod({ profile, id }))
											.children("Remove"),
										h.button
											.class("settings-button", "quiet")
											.on("click", SettingsMessage.ClickedCancelRemove())
											.children("Keep"),
									)
							: [
									Switch(
										h,
										`Enable ${manifest.name}`,
										enabled,
										SettingsMessage.ToggledMod({ profile, id, enabled: !enabled }),
									),
									control?.action
										? h.button
												.class("settings-button")
												.on(
													"click",
													SettingsMessage.ClickedProvider({
														profile,
														id,
														action: control.action,
													}),
												)
												.children(control.action === "Open" ? "Open" : "Install…")
										: manifest.provider
											? null
											: h.button
													.class("settings-button", "quiet")
													.on(
														"click",
														SettingsMessage.EditedMod({
															value: JSON.stringify(manifest, null, 2),
														}),
													)
													.children("Edit"),
									h.button
										.class("settings-icon-button")
										.attrs({
											"aria-label": `Remove ${manifest.name}`,
											title: "Remove mod",
										})
										.on(
											"click",
											SettingsMessage.ClickedRemoveExtension({ id: `mod:${id}` }),
										)
										.children(Icon(h, "close")),
								],
					),
				)
			}),
		),
	)
}

const ExtensionTabs = (h: H, browser: BrowserState, model: SettingsModel) =>
	h.div.class("mod-tabs").children(
		Segmented<typeof SettingsMessage.Type, typeof ExtensionPage.Type>(
			h,
			"Extension source",
			[
				{ value: "Store", label: "Bark Store", glyph: "puzzle" },
				{ value: "Library", label: `Installed · ${browser.mods.length}` },
				// A host without Chrome extensions has only Bark's mods to show.
				...(supports(browser, "Extensions") ? [{ value: "Chrome" as const, label: "Chrome" }] : []),
			],
			model.extensionPage,
			(page) => SettingsMessage.ChangedExtensionPage({ page }),
		),
		model.extensionPage !== "Chrome" &&
			h.button
				.class("settings-button", "mod-custom")
				.on("click", SettingsMessage.EditedMod({ value: "" }))
				.children(Icon(h, "code"), "Custom mod"),
	)

const Store = (h: H, browser: BrowserState, model: SettingsModel) => {
	const listings = searchStore(model.storeQuery)
	return h.section.class("mod-settings").children(
		h.label.class("settings-store-field", "mod-search").children(
			Icon(h, "search"),
			h.input
				.attrs({
					type: "text",
					"aria-label": "Search Bark Store",
					placeholder: "Search mods",
					spellcheck: "false",
					autocomplete: "off",
				})
				.value(model.storeQuery)
				.on("input", ({ value }) => SettingsMessage.SearchedMods({ value })),
			model.storeQuery !== "" &&
				h.button
					.class("settings-icon-button")
					.attr("aria-label", "Clear search")
					.on("click", SettingsMessage.SearchedMods({ value: "" }))
					.children(Icon(h, "close")),
		),
		h.div
			.class("mod-section-line")
			.children(
				h.h3
					.class("settings-group-title")
					.children(model.storeQuery.trim() ? "Search results" : "Made for Bark"),
				h.span.children("No Chrome extensions required"),
			),
		listings.length === 0
			? h.div
					.class("settings-empty")
					.attr("role", "status")
					.children("No matching mods. Try a site, sidebar or palette search.")
			: h.div.class("mod-catalog").children(
					listings.map(({ manifest, glyph, tint, summary }) => {
						const added = browser.mods.some((mod) => mod.manifest.id === manifest.id)
						return h.button
							.class("mod-listing")
							.key(manifest.id)
							.attrs({ "aria-label": `${added ? "Manage" : "View"} ${manifest.name}` })
							.on(
								"click",
								added
									? SettingsMessage.ChangedExtensionPage({ page: "Library" })
									: SettingsMessage.ViewedListing({ id: manifest.id }),
							)
							.children(
								h.span.class("settings-tile", `tile-${tint}`).children(Icon(h, glyph)),
								h.span
									.class("mod-copy")
									.children(
										h.span.class("mod-name").children(manifest.name),
										h.span.class("settings-row-detail").children(summary),
									),
								h.span
									.class("mod-listing-action", added && "installed")
									.attr("title", added ? "Installed" : "Review mod")
									.children(Icon(h, added ? "check" : "plus")),
							)
					}),
				),
	)
}

const StoreDetail = (h: H, browser: BrowserState, model: SettingsModel) => {
	const listing = listingFor(model.listing)
	const manifest = storeManifest(model.listing, model.modHost)
	if (!listing || !manifest) return null
	const problem = modProblem(manifest)
	const profile = activeProfileOf(browser)
	const installed = browser.mods.some((mod) => mod.manifest.id === manifest.id)
	return h.section.class("mod-settings").children(
		h.button
			.class("settings-button", "quiet", "mod-back")
			.on("click", SettingsMessage.ViewedListing({ id: null }))
			.children(Icon(h, "chevron-left"), "Bark Store"),
		h.div.class("settings-card", "mod-detail").children(
			h.div.class("settings-store-head").children(
				h.span
					.class("settings-tile", "large", `tile-${listing.tint}`)
					.children(Icon(h, listing.glyph)),
				h.div
					.class("settings-store-text")
					.children(
						h.h3.class("settings-store-title").children(manifest.name),
						h.span
							.class("settings-row-detail")
							.children(`For ${profile?.name ?? "this profile"} · By Bark`),
					),
				h.button
					.class("settings-button", NativeClass.primary)
					.disabled(problem !== null || installed)
					.on(
						"click",
						SettingsMessage.InstalledListing({
							profile: browser.activeProfileId,
							id: manifest.id,
						}),
					)
					.children(installed ? "Installed" : "Add mod"),
			),
			h.p.class("mod-description").children(listing.detail),
			manifest.content &&
				h.label.class("mod-site").children(
					"Apply to site",
					h.span.class("settings-store-field").children(
						Icon(h, "globe"),
						h.input
							.attrs({
								"aria-label": "Site domain",
								type: "text",
								placeholder: "example.com",
								autocomplete: "off",
								spellcheck: "false",
							})
							.value(model.modHost)
							.on("input", ({ value }) => SettingsMessage.ChangedModHost({ value })),
					),
				),
			h.div
				.class("mod-access")
				.children(
					Icon(h, manifest.content?.js ? "code" : "sliders"),
					h.span.attr("role", "status").children(problem ?? modDetails(manifest)),
				),
			manifest.commands?.map((command) =>
				h.div.class("mod-command").children(Icon(h, "link"), command.title),
			),
			manifest.content?.js &&
				h.span
					.class("settings-row-detail")
					.children(
						"Page scripts run when a document opens. Reload open pages after disabling to clear their changes.",
					),
			h.button
				.class("settings-button", "mod-source")
				.disabled(problem !== null || installed)
				.on("click", SettingsMessage.EditedMod({ value: JSON.stringify(manifest, null, 2) }))
				.children(Icon(h, "code"), "Review or edit manifest"),
		),
	)
}

const Extensions = (h: H, browser: BrowserState, model: SettingsModel) => {
	if (activeProfileOf(browser)?.private) return ChromeExtensions(h, browser, model)
	if (model.modDraft !== null) return ModEditor(h, browser, model.modDraft)
	if (model.listing !== null) return StoreDetail(h, browser, model)
	return [
		ExtensionTabs(h, browser, model),
		Match.value(model.extensionPage).pipe(
			Match.when("Store", () => Store(h, browser, model)),
			Match.when("Library", () => Mods(h, browser, model)),
			Match.when("Chrome", () => h.div.children(ChromeExtensions(h, browser, model))),
			Match.exhaustive,
		),
	]
}

const ChromeExtensions = (h: H, browser: BrowserState, model: SettingsModel) => {
	if (!supports(browser, "Extensions"))
		return [h.p.children("Chrome extensions aren’t available in this version of Bark yet.")]
	const profile = activeProfileOf(browser)
	const note = installNote(browser, model.extensionInput)
	const typedId = extensionIdOf(model.extensionInput)
	const busy = ExtensionInstall.guards.Installing(browser.extensionInstall)
	return [
		h.div.class("settings-store").children(
			h.div
				.class("settings-store-head")
				.children(
					h.span.class("settings-tile", "tile-green", "large").children(Icon(h, "puzzle")),
					h.div
						.class("settings-store-text")
						.children(
							h.span.class("settings-store-title").children("Add extensions"),
							h.span
								.class("settings-store-detail")
								.children(
									profile?.private === true
										? "Extensions added here are removed when you close the Private profile."
										: `Chrome extensions will be added to ${profile?.name ?? "this profile"}.`,
								),
						),
					h.button
						.class("settings-button", NativeClass.primary)
						.on("click", SettingsMessage.ClickedWebStore())
						.children("Open Chrome Web Store"),
				),
			h.label.class("settings-store-field").children(
				Icon(h, "link"),
				h.input
					.attrs({
						type: "text",
						"aria-label": "Chrome Web Store link or id",
						placeholder: "Paste a Chrome Web Store link or extension ID",
						spellcheck: "false",
						autocomplete: "off",
					})
					.value(model.extensionInput)
					.on("input", ({ value }) => SettingsMessage.UpdatedExtensionInput({ value }))
					.on("keydown", ({ key, composing }) =>
						key === "Enter" && !composing
							? SettingsMessage.PressedExtensionInputEnter()
							: undefined,
					),
				h.button
					.class("settings-button", NativeClass.primary)
					.disabled(
						typedId === null || busy || browser.extensions.some((each) => each.id === typedId),
					)
					.on("click", SettingsMessage.ClickedInstallTyped())
					.children(busy ? "Installing…" : "Install"),
			),
			note === null
				? null
				: h.p
						.class("settings-store-note", `tone-${note.tone}`)
						.attr("role", "status")
						.children(note.text),
		),
		profile?.private !== true &&
			!browser.mods.some((mod) => mod.manifest.provider) &&
			h.div.class("mod-companion").children(
				Icon(h, "key"),
				h.span
					.class("settings-row-text")
					.children(
						h.span.class("settings-row-label").children("1Password shortcut"),
						h.span.class("settings-row-detail").children("Requires the Chrome extension."),
					),
				h.button
					.class("settings-button")
					.on(
						"click",
						SettingsMessage.EditedMod({ value: JSON.stringify(ONE_PASSWORD_MOD, null, 2) }),
					)
					.children("Add shortcut…"),
			),
		h.section
			.class("settings-group")
			.children(
				h.h3
					.class("settings-group-title")
					.children(
						browser.extensions.length === 0
							? "Installed"
							: `Installed · ${browser.extensions.length}`,
					),
				browser.extensions.length === 0
					? h.div.class("settings-empty").children("Extensions you install will appear here.")
					: h.div
							.class("settings-card")
							.children(
								browser.extensions.map((extension) =>
									ExtensionRow(h, extension, model.removing),
								),
							),
				browser.extensions.some((each) => each.webKit === "Available" || each.webKit === "Loading") &&
					h.p
						.class("settings-store-note")
						.children("Extension settings can differ between Chromium and WebKit."),
				browser.extensions.some(
					(each) =>
						each.id === UBLOCK_LITE && (each.webKit === "Available" || each.webKit === "Loading"),
				) &&
					h.p
						.class("settings-store-note")
						.children(
							"On startup, WebKit may load pages before uBlock Origin Lite starts blocking.",
						),
			),
		h.section.class("settings-group").children(
			h.h3.class("settings-group-title").children("Popular"),
			h.ul
				.class("settings-popular-grid")
				.attr("aria-label", "Popular extensions")
				.children(POPULAR_EXTENSIONS.map((pick) => PopularCard(h, browser, pick))),
		),
	]
}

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
const Content = (h: H, browser: BrowserState, model: SettingsModel) => {
	const page = Page(h).key(model.section)
	return Match.value(model.section).pipe(
		Match.when("General", () => page.children(General(h, browser, model))),
		Match.when("Appearance", () => AppearanceSettings(h, { props: browser })),
		Match.when("Profiles", () => page.children(Profiles(h, browser, model))),
		Match.when("Extensions", () => page.children(Extensions(h, browser, model))),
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

/** The command that installs what the field holds, when it holds a Web Store id not installed yet. */
const installTyped = (model: SettingsModel) => {
	const id = extensionIdOf(model.extensionInput)
	const browser = model.browser
	if (id === null || browser === null || browser.extensions.some((each) => each.id === id)) return null
	return send(ShellCommand.cases.InstallExtension.make({ id }))
}

export const SettingsNoDeps = SettingsDef.make({
	init: () => ({
		browser: null,
		leaving: null,
		section: "General" as const,
		nameDraft: null,
		extensionInput: "",
		...storeDefaults,
		removing: null,
		searchDraft: null,
		keywordDraft: EMPTY_KEYWORD,
		routeDraft: EMPTY_ROUTE,
		clearing: DEFAULT_BROWSING_DATA,
		clearStep: "Choosing" as const,
	}),
	update: {
		ChangedBrowserState: ($, { state }) => {
			const wasOpen = isOpen($.model.browser)
			if (isOpen(state)) {
				const asked = askedSection(state)
				if (wasOpen) {
					// What was pasted is cleared once its extension is in.
					const typed = extensionIdOf($.model.extensionInput)
					const added = typed !== null && state.extensions.some((each) => each.id === typed)
					// Asked again for a section while open (Clear browsing data… from the menu): it goes there.
					const section =
						asked !== null && asked !== askedSection($.model.browser) ? asked : $.model.section
					if (state.activeProfileId !== $.model.browser?.activeProfileId)
						return $.evolve({
							browser: state,
							section,
							...storeDefaults,
							removing: null,
							extensionInput: "",
						})
					return $.evolve({
						browser: state,
						section,
						extensionInput: added ? "" : $.model.extensionInput,
					})
				}
				// Opened, or again mid-fade: on the section asked for, or the last one, which gets the keyboard.
				const section = asked ?? $.model.section
				return $.evolve({
					browser: state,
					leaving: null,
					nameDraft: null,
					section,
					...storeDefaults,
					removing: null,
					searchDraft: null,
					clearStep: "Choosing",
				}).run(HtmlCommand.focus(SectionTab.at(section), silent))
			}
			if (!wasOpen) return $.evolve({ browser: state })
			// A name still being typed is kept, as leaving its field would.
			const save = saveName($.model)
			const next = $.evolve({ browser: state, leaving: $.model.browser, nameDraft: null }).run(
				waitForExit(PALETTE_EXIT_MS, SettingsMessage.CompletedWaitForExit()),
			)
			return save === null ? next : next.run(save)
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
		ClickedAction: ($, { id }) => $.run(runAction(id)),
		ClickedAddressBar: ($, { place }) =>
			$.model.browser?.addressBar === place
				? $.model
				: $.run(send(ShellCommand.cases.SetAddressBar.make({ place }))),
		ClickedArchiveAfter: ($, { after }) =>
			$.run(send(ShellCommand.cases.SetArchiveAfter.make({ after }))),
		ClickedLittleArcArchiveAfter: ($, { after }) =>
			$.run(send(ShellCommand.cases.SetLittleArcArchiveAfter.make({ after }))),
		ClickedMemorySaver: ($, { mode }) =>
			$.model.browser?.memorySaver === mode
				? $.model
				: $.run(send(ShellCommand.cases.SetMemorySaver.make({ mode }))),
		ClickedProfile: ($, { id }) => $.run(send(ShellCommand.cases.SelectProfile.make({ id }))),
		ClickedProfileMore: ($, { id, x, y }) =>
			$.run(send(ShellCommand.cases.ShowProfileMenu.make({ id, x: Math.round(x), y: Math.round(y) }))),
		UpdatedProfileName: ($, { id, value }) => {
			// Typing in another profile's field first keeps what was typed in the last one.
			const save = $.model.nameDraft !== null && $.model.nameDraft.id !== id ? saveName($.model) : null
			const next = $.evolve({ nameDraft: { id, name: value } })
			return save === null ? next : next.run(save)
		},
		PressedProfileNameEnter: ($) => {
			const save = saveName($.model)
			return save === null ? $.model : $.evolve({ nameDraft: null }).run(save)
		},
		BlurredProfileName: ($) => {
			const save = saveName($.model)
			return save === null ? $.model : $.evolve({ nameDraft: null }).run(save)
		},
		ChangedExtensionPage: ($, { page }) =>
			$.evolve({ ...storeDefaults, extensionPage: page, removing: null }),
		SearchedMods: ($, { value }) => $.evolve({ storeQuery: value }),
		ViewedListing: ($, { id }) => {
			const browser = $.model.browser
			const url = browser?.tabs.find((tab) => tab.id === browser.activeTabId)?.url
			return $.evolve({ listing: id, modHost: url ? (boostHostOf(url) ?? "") : "", removing: null })
		},
		ChangedModHost: ($, { value }) => $.evolve({ modHost: value }),
		InstalledListing: ($, { id, profile }) => {
			const browser = $.model.browser
			const manifest = storeManifest(id, $.model.modHost)
			if (
				!browser ||
				browser.activeProfileId !== profile ||
				activeProfileOf(browser)?.private ||
				id !== $.model.listing ||
				!manifest ||
				modProblem(manifest) ||
				browser.mods.some((mod) => mod.manifest.id === id)
			)
				return $.model
			return $.evolve({ ...storeDefaults, extensionPage: "Library" }).run(
				send(ShellCommand.cases.SaveMod.make({ profile, manifest })),
			)
		},
		EditedMod: ($, { value }) => $.evolve({ modDraft: value, removing: null }),
		ClickedProvider: ($, { profile, id, action }) =>
			$.run(send(ShellCommand.cases.UseModProvider.make({ profile, id, action }))),
		ClickedSaveMod: ($) => {
			const profile = $.model.browser?.activeProfileId
			const result = parseMod($.model.modDraft)
			if (!profile || Result.isFailure(result) || modProblem(result.success)) return $.model
			return $.evolve({ ...storeDefaults, extensionPage: "Library" }).run(
				send(ShellCommand.cases.SaveMod.make({ profile, manifest: result.success })),
			)
		},
		ToggledSurface: ($, { profile, id, surface, visible }) =>
			$.run(send(ShellCommand.cases.SetModSurface.make({ profile, id, surface, visible }))),
		ToggledMod: ($, { profile, id, enabled }) =>
			$.run(send(ShellCommand.cases.SetModEnabled.make({ profile, id, enabled }))),
		RemovedMod: ($, { profile, id }) =>
			$.evolve({ removing: null, modDraft: null }).run(
				send(ShellCommand.cases.RemoveMod.make({ profile, id })),
			),
		UpdatedExtensionInput: ($, { value }) => $.evolve({ extensionInput: value }),
		PressedExtensionInputEnter: ($) => {
			const install = installTyped($.model)
			return install === null ? $.model : $.run(install)
		},
		ClickedInstallTyped: ($) => {
			const install = installTyped($.model)
			return install === null ? $.model : $.run(install)
		},
		ClickedInstallPopular: ($, { id }) => $.run(send(ShellCommand.cases.InstallExtension.make({ id }))),
		ClickedWebStore: ($) =>
			$.run(send(ShellCommand.cases.OpenTab.make({ input: WEB_STORE_URL }))).run(closeOverlay),
		ClickedRemoveExtension: ($, { id }) => $.evolve({ removing: id }),
		ClickedConfirmRemove: ($, { id }) =>
			$.evolve({ removing: null }).run(send(ShellCommand.cases.UninstallExtension.make({ id }))),
		ClickedCancelRemove: ($) => $.evolve({ removing: null }),
		ClickedExtensionPin: ($, { id }) =>
			$.run(send(ShellCommand.cases.ToggleExtensionPinned.make({ id }))),
		ClickedUsageSharing: ($, { enabled }) =>
			$.run(send(ShellCommand.cases.SetUsageSharing.make({ enabled }))),
		ClickedPrivacyPolicy: ($) => $.run(send(ShellCommand.cases.ShowPrivacyPolicy.make({}))),
		ClickedContentBlocking: ($, { enabled }) =>
			$.run(send(ShellCommand.cases.SetContentBlocking.make({ enabled }))),
		ClickedBlockingList: ($, { id, enabled }) =>
			$.run(send(ShellCommand.cases.SetBlockingList.make({ id, enabled }))),
		ClickedUpdateBlockingLists: ($) => $.run(send(ShellCommand.cases.UpdateBlockingLists.make({}))),
		ClickedConfirmQuit: ($, { confirm }) =>
			$.run(send(ShellCommand.cases.SetConfirmQuit.make({ confirm }))),
		ClickedWindowButtonsShown: ($, { shown }) =>
			$.run(send(ShellCommand.cases.SetWindowButtonsShown.make({ shown }))),
		ChangedSearchEngine: ($, { name }) => {
			const browser = $.model.browser
			if (browser === null || !isEngineName(name)) return $.model
			// The user's own takes its template first; a preset is chosen at once.
			if (name === "Custom") return $.evolve({ searchDraft: customTemplateOf(browser, $.model) })
			return $.evolve({ searchDraft: null }).run(
				send(ShellCommand.cases.SetSearchEngine.make({ engine: SearchEngine.make({ _tag: name }) })),
			)
		},
		UpdatedSearchTemplate: ($, { value }) => $.evolve({ searchDraft: value }),
		UpdatedKeywordDraft: ($, { field, value }) =>
			$.evolve({ keywordDraft: { ...$.model.keywordDraft, [field]: value } }),
		ClickedAddKeyword: ($) => {
			const search = draftedKeyword($.model)
			return search === null
				? $.model
				: $.evolve({ keywordDraft: EMPTY_KEYWORD }).run(
						send(ShellCommand.cases.AddSiteSearch.make({ search })),
					)
		},
		UpdatedRouteText: ($, { value }) => $.evolve({ routeDraft: { ...$.model.routeDraft, text: value } }),
		ClickedRouteMatch: ($, { match }) => $.evolve({ routeDraft: { ...$.model.routeDraft, match } }),
		ClickedRouteDestination: ($, { to }) => $.evolve({ routeDraft: { ...$.model.routeDraft, to } }),
		ClickedAddRoute: ($, { to }) => {
			const { match, text } = $.model.routeDraft
			const kept = keptLinkRouteText(text)
			if (kept === null) return $.model
			return $.evolve({ routeDraft: { ...EMPTY_ROUTE, match, to } }).run(
				send(
					ShellCommand.cases.AddLinkRoute.make({
						match,
						text: kept,
						destination: destinationOf(to),
					}),
				),
			)
		},
		ClickedRemoveRoute: ($, { id }) => $.run(send(ShellCommand.cases.RemoveLinkRoute.make({ id }))),
		ClickedMoveRoute: ($, { id, up }) => $.run(send(ShellCommand.cases.MoveLinkRoute.make({ id, up }))),
		ClickedLinkFallback: ($, { to }) =>
			$.run(send(ShellCommand.cases.SetLinkRouteFallback.make({ destination: destinationOf(to) }))),
		ClickedSearchSuggestions: ($, { on }) =>
			$.run(send(ShellCommand.cases.SetSearchSuggestions.make({ mode: on ? "On" : "Off" }))),
		ClickedRemoveKeyword: ($, { keyword }) =>
			$.run(send(ShellCommand.cases.RemoveSiteSearch.make({ keyword }))),
		ClickedSaveSearchTemplate: ($) => {
			const save = saveTemplate($.model)
			return save === null ? $.model : $.evolve({ searchDraft: null }).run(save)
		},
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
		PressedEscape: ($) => {
			// Escape in a name being typed puts the name back first; a second one closes the sheet.
			if ($.model.nameDraft !== null) return $.evolve({ nameDraft: null })
			if ($.model.removing !== null) return $.evolve({ removing: null })
			if ($.model.section === "Extensions") {
				if ($.model.modDraft !== null) return $.evolve({ modDraft: null })
				if ($.model.listing !== null) return $.evolve({ listing: null })
				if ($.model.storeQuery) return $.evolve({ storeQuery: "" })
			}
			if ($.model.clearStep === "Confirming") return $.evolve({ clearStep: "Choosing" })
			if ($.model.searchDraft !== null) return $.evolve({ searchDraft: null })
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
})

export const Settings = SettingsNoDeps.pipe(
	Component.provide(Layer.mergeAll(WaitForExit.layer, SendShellCommand.layer)),
)
