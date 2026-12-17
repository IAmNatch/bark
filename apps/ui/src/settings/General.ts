/**
 * Settings ▸ General: the default browser, the engine to try a site in, the search engine and its keywords, the
 * layout, Air Traffic Control, tabs and windows, and imports. A custom search's template, a keyword and a route
 * being added are this page's own drafts: kept while another section shows, the template put back as the sheet
 * opens or takes Escape (`signals.ts`).
 */
import {
	ActionId,
	actionAvailable,
	AddressBarPlace,
	addedSiteSearch,
	ARCHIVE_AFTER,
	ArchiveAfter,
	archiveAfterLabel,
	BrowserState,
	drawsOwnButtons,
	isSearchTemplate,
	keptLinkRouteText,
	keptSiteSearch,
	LinkDestination,
	type LinkRoute,
	LinkRouteMatch,
	linkRouteMatchLabel,
	LITTLE_ARC_ARCHIVE_AFTER,
	LittleArcArchiveAfter,
	littleArcArchiveAfterLabel,
	MAX_LINK_ROUTES,
	MAX_SITE_SEARCHES,
	MEMORY_SAVER,
	MemorySaver,
	memorySaverDescription,
	memorySaverLabel,
	ProfileId,
	SEARCH_ENGINES,
	SearchEngine,
	searchEngineLabel,
	ShellCommand,
	suggestsSearches,
	supports,
	takesWords,
} from "@bark/protocol"
import { Component, UiSchema, type View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Match, Schema } from "effect"
import { Icon } from "../Icon.ts"
import { isMac } from "../keys.ts"
import { runAction, send, SendShellCommand } from "../SendShellCommand.ts"
import { Shortcut } from "../SheetControls.ts"
import {
	ActionButton as ActionButtonOf,
	activeProfileOf,
	Group,
	Page,
	Row,
	Segmented,
	Switch,
} from "./parts.ts"
import { DraftEvents, type PutBack, SheetSignal, sheetSignals } from "./signals.ts"
import { settingsPart } from "./part.ts"

const GeneralMessage = UiSchema.TaggedEnum({
	Signaled: { signal: SheetSignal },
	ClickedAction: { id: ActionId },
	ClickedAddressBar: { place: AddressBarPlace },
	ClickedArchiveAfter: { after: ArchiveAfter },
	ClickedLittleArcArchiveAfter: { after: LittleArcArchiveAfter },
	ClickedMemorySaver: { mode: MemorySaver },
	ClickedConfirmQuit: { confirm: Schema.Boolean },
	ClickedShareFavorites: { enabled: Schema.Boolean },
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
})

const GeneralModel = Schema.Struct({
	/** A custom search's template as it is being typed, saved with Return or Save; `null` while not. */
	searchDraft: Schema.NullOr(Schema.String),
	/** A site search or shortcut being added, by its name, keyword and address. */
	keywordDraft: Schema.Struct({ name: Schema.String, keyword: Schema.String, template: Schema.String }),
	/**
	 * An Air Traffic Control route being added: how it matches, its text, and where it sends a link (`to`:
	 * `MostRecent`, `LittleArc` or a profile's id).
	 */
	routeDraft: Schema.Struct({ match: LinkRouteMatch, text: Schema.String, to: Schema.String }),
})
type GeneralModel = typeof GeneralModel.Type

const GeneralDef = Html.component({
	name: "GeneralSettings",
	props: BrowserState,
	model: GeneralModel,
	message: GeneralMessage,
	events: DraftEvents,
})
type H = Component.Helper<typeof GeneralDef>
type Child = View.Input<typeof GeneralMessage.Type>
type Up = Component.Update<GeneralModel, typeof GeneralMessage.Type, typeof DraftEvents.Type, BrowserState>

/** A button that runs one of the browser's actions, dimmed while the action can do nothing. */
const ActionButton = (h: H, browser: BrowserState, id: ActionId, label?: string, primary = false) =>
	ActionButtonOf(h, browser, id, (id) => GeneralMessage.ClickedAction({ id }), label, primary)

/** Escape puts a custom template being typed back, wherever the sheet is. */
const putBackOf = (model: GeneralModel): PutBack => (model.searchDraft === null ? "Nothing" : "Always")

/** `$.evolve(patch)`, telling the sheet when it changes what Escape would put back. */
const evolve = ($: Up, patch: Partial<GeneralModel>) => {
	const putBack = putBackOf({ ...$.model, ...patch })
	return putBack === putBackOf($.model)
		? $.evolve(patch)
		: $.evolve(patch).emit(DraftEvents.ChangedPutBack({ putBack }))
}

/** The search engine's choices, the presets and then the user's own. */
const ENGINE_CHOICES: ReadonlyArray<{ readonly name: SearchEngine["_tag"]; readonly label: string }> = [
	...SEARCH_ENGINES.map(({ name, label }) => ({ name, label })),
	{ name: "Custom", label: "Custom…" },
]
const isEngineName = Schema.is(Schema.Literals(ENGINE_CHOICES.map(({ name }) => name)))

/** The custom template shown: the one being typed, else the one saved, else none yet. */
const customTemplateOf = (browser: BrowserState, model: GeneralModel) =>
	model.searchDraft ??
	(SearchEngine.guards.Custom(browser.searchEngine) ? browser.searchEngine.template : "")

/** The command that saves the typed template as the search engine, when it can search. */
const saveTemplate = (model: GeneralModel) =>
	model.searchDraft === null || !isSearchTemplate(model.searchDraft)
		? null
		: send(
				ShellCommand.cases.SetSearchEngine.make({
					engine: SearchEngine.cases.Custom.make({ template: model.searchDraft.trim() }),
				}),
			)

/** Where the address field and the palette search what is not an address, and a template of one's own. */
const SearchRows = (h: H, browser: BrowserState, model: GeneralModel) => {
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
				.attrs(settingsPart("settings-select"))
				.attr("aria-label", "Search engine")
				.value(chosen)
				.on("change", ({ value }) => GeneralMessage.ChangedSearchEngine({ name: value }))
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
			h.div.attrs(settingsPart("settings-row", { "search-template": true })).children(
				h.label.attrs(settingsPart("settings-store-field")).children(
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
						.on("input", ({ value }) => GeneralMessage.UpdatedSearchTemplate({ value }))
						.on("keydown", ({ key, composing }) =>
							key === "Enter" && !composing
								? GeneralMessage.ClickedSaveSearchTemplate()
								: undefined,
						),
					h.button
						.attrs(settingsPart("settings-button", { primary: true }))
						.disabled(!valid || saved)
						.on("click", GeneralMessage.ClickedSaveSearchTemplate())
						.children(saved ? "Saved" : "Save"),
				),
				template.trim() !== "" &&
					!valid &&
					h.p
						.attrs(settingsPart("settings-store-note", { "tone-error": true }))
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
const LinkRows = (h: H, browser: BrowserState, model: GeneralModel): Array<Child> => {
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
					.attrs(settingsPart("settings-icon-button"))
					.disabled(index === 0)
					.attrs({ "aria-label": `Move ${route.text} up`, title: "Move up" })
					.on("click", GeneralMessage.ClickedMoveRoute({ id: route.id, up: true }))
					.children(Icon(h, "chevron-up")),
				h.button
					.attrs(settingsPart("settings-icon-button"))
					.disabled(index === routes.length - 1)
					.attrs({ "aria-label": `Move ${route.text} down`, title: "Move down" })
					.on("click", GeneralMessage.ClickedMoveRoute({ id: route.id, up: false }))
					.children(Icon(h, "chevron-down")),
				h.button
					.attrs(settingsPart("settings-button"))
					.attr("aria-label", `Remove ${route.text}`)
					.on("click", GeneralMessage.ClickedRemoveRoute({ id: route.id }))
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
				(to) => GeneralMessage.ClickedLinkFallback({ to }),
			),
		),
		...routes.map(routeRow),
		h.div.attrs(settingsPart("settings-row", { "search-template": true })).children(
			Segmented(
				h,
				"New route matches",
				LinkRouteMatch.literals.map((match) => ({ value: match, label: linkRouteMatchLabel(match) })),
				draft.match,
				(match) => GeneralMessage.ClickedRouteMatch({ match }),
			),
			h.div.attrs(settingsPart("settings-store-field")).children(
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
					.on("input", ({ value }) => GeneralMessage.UpdatedRouteText({ value }))
					.on("keydown", ({ key, composing }) =>
						key === "Enter" && !composing ? GeneralMessage.ClickedAddRoute({ to }) : undefined,
					),
				h.button
					.attrs(settingsPart("settings-button", { primary: true }))
					.disabled(full || keptLinkRouteText(draft.text) === null)
					.on("click", GeneralMessage.ClickedAddRoute({ to }))
					.children("Add Route"),
			),
			Segmented(h, "New route opens in", destinations, to, (value) =>
				GeneralMessage.ClickedRouteDestination({ to: value }),
			),
			h.p
				.attrs(settingsPart("settings-store-note", { "tone-error": full }))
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
const draftedKeyword = (browser: BrowserState, model: GeneralModel) => {
	const search = { ...model.keywordDraft, color: null }
	return addedSiteSearch(browser.siteSearches, search) === null ? null : keptSiteSearch(search)
}

/**
 * The user's keywords, as Arc's and Chromium's site searches: each typed in the palette and Tab searches
 * its site, or, for an address without `%s`, typed out and Return opens it. Then a row adding one.
 */
const KeywordRows = (h: H, browser: BrowserState, model: GeneralModel): Array<Child> => {
	const draft = model.keywordDraft
	const kept = draftedKeyword(browser, model)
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
			.on("input", ({ value }) => GeneralMessage.UpdatedKeywordDraft({ field: name, value }))
			.on("keydown", ({ key, composing }) =>
				key === "Enter" && !composing ? GeneralMessage.ClickedAddKeyword() : undefined,
			)
	const replacing = kept !== null && browser.siteSearches.some((each) => each.keyword === kept.keyword)
	return [
		...browser.siteSearches.map((search) =>
			Row(
				h,
				`${search.keyword} — ${search.name}`,
				takesWords(search) ? `Searches ${search.template}` : `Opens ${search.template}`,
				h.button
					.attrs(settingsPart("settings-button"))
					.attr("aria-label", `Remove ${search.keyword}`)
					.on("click", GeneralMessage.ClickedRemoveKeyword({ keyword: search.keyword }))
					.children("Remove"),
			),
		),
		h.div.attrs(settingsPart("settings-row", { "search-template": true })).children(
			h.div.attrs(settingsPart("settings-store-field")).children(
				Icon(h, "search"),
				field("keyword", "Keyword", "yt"),
				field("name", "Keyword name", "YouTube"),
				field("template", "Keyword address", "https://www.youtube.com/results?search_query=%s"),
				h.button
					.attrs(settingsPart("settings-button", { primary: true }))
					.disabled(kept === null)
					.on("click", GeneralMessage.ClickedAddKeyword())
					.children(replacing ? "Replace" : "Add"),
			),
			h.p
				.attrs(
					settingsPart("settings-store-note", {
						"tone-error": draft.template.trim() !== "" && kept === null,
					}),
				)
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
		Switch(h, "Show window buttons", shown, GeneralMessage.ClickedWindowButtonsShown({ shown: !shown })),
	)
}

/** A small window in the active theme, with the address field in its actual position. */
const LayoutPreview = (h: H, place: AddressBarPlace) =>
	h.span
		.attrs(settingsPart("settings-window", undefined, { layout: place }))
		.attr("aria-hidden", "true")
		.children(
			h.span.attrs(settingsPart("settings-window-page")),
			h.span.attrs(settingsPart("settings-window-tabs")),
			h.span.attrs(settingsPart("settings-window-address")),
		)

const ADDRESS_PLACES: ReadonlyArray<{ readonly value: AddressBarPlace; readonly label: string }> = [
	{ value: "Unified", label: "Unified" },
	{ value: "TopBar", label: "Top" },
	{ value: "Sidebar", label: "Sidebar" },
]

const General = (h: H, browser: BrowserState, model: GeneralModel) => {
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
					? h.span.attrs(settingsPart("settings-status")).children(Icon(h, "check"), "Bark")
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
							? "Reload this tab in the next engine with this site's cookies."
							: "Open this page in a separate window. Sign-ins stay with each engine.",
					ActionButton(h, browser, "OpenInOtherEngine"),
				),
			browser.engineTrial &&
				actionAvailable("ToggleSiteEngine", browser) &&
				(browser.engineTrial.sameWindow
					? Row(
							h,
							`Site engine · ${browser.engineTrial.siteEngine}`,
							`Choose which engine opens pages from ${browser.engineTrial.origin}.`,
							ActionButton(h, browser, "ToggleSiteEngine"),
						)
					: Row(
							h,
							"Use Chromium for this site",
							`Open addresses for ${browser.engineTrial.origin} from the command bar in Chromium until you close this window.`,
							Switch(
								h,
								"Use Chromium for this site",
								browser.engineTrial.siteEngine === "Chromium",
								GeneralMessage.ClickedAction({ id: "ToggleSiteEngine" }),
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
						GeneralMessage.ClickedSearchSuggestions({ on: browser.searchSuggestions !== "On" }),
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
					(place) => GeneralMessage.ClickedAddressBar({ place }),
					(place) => LayoutPreview(h, place),
				),
			),
			Row(h, "Show sidebar", null, [
				Shortcut(h, "⌘S", mac),
				Switch(
					h,
					"Show sidebar",
					browser.sidebarVisible,
					GeneralMessage.ClickedAction({ id: "ToggleSidebar" }),
				),
			]),
			Row(
				h,
				"Share Favorites across profiles",
				"Shared Favorites open in the current profile. Private profiles stay separate.",
				Switch(
					h,
					"Share Favorites across profiles",
					browser.shareFavorites,
					GeneralMessage.ClickedShareFavorites({ enabled: !browser.shareFavorites }),
				),
			),
			Row(h, "Sidebar width", "Drag the edge of the sidebar to resize it.", [
				h.span.attrs(settingsPart("settings-measure")).children(`${browser.sidebarWidth} px`),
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
					(after) => GeneralMessage.ClickedArchiveAfter({ after }),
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
							(after) => GeneralMessage.ClickedLittleArcArchiveAfter({ after }),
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
					(mode) => GeneralMessage.ClickedMemorySaver({ mode }),
				),
			),
			supports(browser, "QuitConfirmation") &&
				Row(h, "Ask before quitting", null, [
					Shortcut(h, "⌘Q", mac),
					Switch(
						h,
						"Ask before quitting",
						browser.confirmQuit,
						GeneralMessage.ClickedConfirmQuit({ confirm: !browser.confirmQuit }),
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
export const GeneralSettings = GeneralDef.make({
	init: () => ({ searchDraft: null, keywordDraft: EMPTY_KEYWORD, routeDraft: EMPTY_ROUTE }),
	update: {
		Signaled: ($, { signal }) =>
			SheetSignal.match(signal, {
				// Opened, the template being typed is put back; the keyword and the route being added stay.
				OpenedSheet: () => evolve($, { searchDraft: null }),
				ClosedSheet: () => $.model,
				SwitchedProfile: () => $.model,
				ReceivedExtensions: () => $.model,
				PressedEscape: ({ page }) =>
					page === "General" ? evolve($, { searchDraft: null }) : $.model,
			}),
		ClickedAction: ($, { id }) => $.run(runAction(id)),
		ClickedAddressBar: ($, { place }) =>
			$.props.addressBar === place
				? $.model
				: $.run(send(ShellCommand.cases.SetAddressBar.make({ place }))),
		ClickedArchiveAfter: ($, { after }) =>
			$.run(send(ShellCommand.cases.SetArchiveAfter.make({ after }))),
		ClickedLittleArcArchiveAfter: ($, { after }) =>
			$.run(send(ShellCommand.cases.SetLittleArcArchiveAfter.make({ after }))),
		ClickedMemorySaver: ($, { mode }) =>
			$.props.memorySaver === mode
				? $.model
				: $.run(send(ShellCommand.cases.SetMemorySaver.make({ mode }))),
		ClickedShareFavorites: ($, { enabled }) =>
			$.run(send(ShellCommand.cases.SetShareFavorites.make({ enabled }))),
		ClickedConfirmQuit: ($, { confirm }) =>
			$.run(send(ShellCommand.cases.SetConfirmQuit.make({ confirm }))),
		ClickedWindowButtonsShown: ($, { shown }) =>
			$.run(send(ShellCommand.cases.SetWindowButtonsShown.make({ shown }))),
		ChangedSearchEngine: ($, { name }) => {
			if (!isEngineName(name)) return $.model
			// The user's own takes its template first; a preset is chosen at once.
			if (name === "Custom") return evolve($, { searchDraft: customTemplateOf($.props, $.model) })
			return evolve($, { searchDraft: null }).run(
				send(ShellCommand.cases.SetSearchEngine.make({ engine: SearchEngine.make({ _tag: name }) })),
			)
		},
		UpdatedSearchTemplate: ($, { value }) => evolve($, { searchDraft: value }),
		UpdatedKeywordDraft: ($, { field, value }) =>
			$.evolve({ keywordDraft: { ...$.model.keywordDraft, [field]: value } }),
		ClickedAddKeyword: ($) => {
			const search = draftedKeyword($.props, $.model)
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
			return save === null ? $.model : evolve($, { searchDraft: null }).run(save)
		},
	},
	subscriptions: () => [sheetSignals((signal) => GeneralMessage.Signaled({ signal }))],
	view: (h, model) => Page(h).children(General(h, h.props, model)),
}).pipe(Component.provide(SendShellCommand.layer))
