/**
 * Settings ▸ Extensions: the Bark Store's mods, those installed, and Chrome's extensions, to add from the Web
 * Store or by a pasted link. What is typed and where the page is (a listing, a manifest being edited, a search,
 * a Remove asked to confirm) are this page's own: kept while another section shows, and put back as the
 * sheet opens, as another profile becomes active, or by Escape (`signals.ts`).
 */
import {
	BrowserState,
	boostHostOf,
	type Extension,
	ExtensionInstall,
	extensionIdOf,
	hasModSurface,
	ModSurface,
	type ModManifest,
	modProblem,
	ONE_PASSWORD_MOD,
	ProfileId,
	parseMod,
	providerControl,
	ShellCommand,
	supports,
} from "@bark/protocol"
import { Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Match, Result, Schema } from "effect"
import { Icon } from "../Icon.ts"
import { listingFor, searchStore, storeManifest } from "../mods/store.ts"
import { closeOverlay } from "../overlay-exit.ts"
import { send, SendShellCommand } from "../SendShellCommand.ts"
import { firstGlyph } from "../tabs.ts"
import { activeProfileOf, Page, Segmented, Switch } from "./parts.ts"
import { DraftEvents, type PutBack, SheetSignal, sheetSignals } from "./signals.ts"
import { settingsPart } from "./part.ts"
import { ariaFlag } from "../aria.ts"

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

const ExtensionPage = Schema.Literals(["Store", "Library", "Chrome"])
const storeDefaults = {
	extensionPage: "Store" as const,
	storeQuery: "",
	listing: null,
	modHost: "",
	modDraft: null,
}

const ExtensionsMessage = UiSchema.TaggedEnum({
	Signaled: { signal: SheetSignal },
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
})

const ExtensionsModel = Schema.Struct({
	/** What is typed or pasted in the field that installs an extension by its link or id. */
	extensionInput: Schema.String,
	extensionPage: ExtensionPage,
	storeQuery: Schema.String,
	listing: Schema.NullOr(Schema.String),
	modHost: Schema.String,
	modDraft: Schema.NullOr(Schema.String),
	/** The extension whose Remove was clicked once, which asks to be clicked again. */
	removing: Schema.NullOr(Schema.String),
})
type ExtensionsModel = typeof ExtensionsModel.Type

const ExtensionsDef = Html.component({
	name: "ExtensionsSettings",
	props: BrowserState,
	model: ExtensionsModel,
	message: ExtensionsMessage,
	events: DraftEvents,
})
type H = Component.Helper<typeof ExtensionsDef>
type Up = Component.Update<
	ExtensionsModel,
	typeof ExtensionsMessage.Type,
	typeof DraftEvents.Type,
	BrowserState
>

/**
 * Escape puts a Remove asked to confirm back wherever the sheet is, and a manifest being edited, a listing open
 * or a search only while this is the section shown.
 */
const putBackOf = (model: ExtensionsModel): PutBack =>
	model.removing !== null
		? "Always"
		: model.modDraft !== null || model.listing !== null || model.storeQuery !== ""
			? "WhenShown"
			: "Nothing"

/** `$.evolve(patch)`, telling the sheet when it changes what Escape would put back. */
const evolve = ($: Up, patch: Partial<ExtensionsModel>) => {
	const putBack = putBackOf({ ...$.model, ...patch })
	return putBack === putBackOf($.model)
		? $.evolve(patch)
		: $.evolve(patch).emit(DraftEvents.ChangedPutBack({ putBack }))
}

/** What Escape puts back: a Remove asked to confirm, then a manifest being edited, a listing, a search. */
const escaped = (model: ExtensionsModel): Partial<ExtensionsModel> | null =>
	model.removing !== null
		? { removing: null }
		: model.modDraft !== null
			? { modDraft: null }
			: model.listing !== null
				? { listing: null }
				: model.storeQuery
					? { storeQuery: "" }
					: null

/** The command that installs what the field holds, when it holds a Web Store id not installed yet. */
const installTyped = (browser: BrowserState, model: ExtensionsModel) => {
	const id = extensionIdOf(model.extensionInput)
	if (id === null || browser.extensions.some((each) => each.id === id)) return null
	return send(ShellCommand.cases.InstallExtension.make({ id }))
}

/** A tile with the extension's first letter, while Settings has no icon for it. */
const LetterTile = (h: H, name: string, tint: string) =>
	h.span
		.attrs(settingsPart("settings-tile", { letter: true }, { tint }))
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

const extensionEngines = ({ runtimes = [] }: Extension) => {
	if (!runtimes.length) return ""
	const available = runtimes.filter((each) => each.status === "Available").map((each) => each.engine)
	const loading = runtimes.filter((each) => each.status === "Loading").map((each) => each.engine)
	const failed = runtimes.filter((each) => each.status === "Failed").map((each) => each.engine)
	const labels: string[] = []
	if (available.length)
		labels.push(available.join(" and ") + (available.length === 1 && runtimes.length > 1 ? " only" : ""))
	if (loading.length) labels.push("Starting in " + loading.join(" and ") + "…")
	if (failed.length) labels.push(failed.join(" and ") + " failed to load")
	return " · " + (labels.join(" · ") || "Unavailable in this build")
}
const running = (extension: Extension) =>
	extension.runtimes?.filter((each) => each.status === "Available" || each.status === "Loading") ?? []

const ExtensionRow = (h: H, extension: Extension, removing: string | null) =>
	h.div.attrs(settingsPart("settings-row", { "extension-row": true })).children(
		LetterTile(h, extension.name, tintOf(extension.id)),
		h.div
			.attrs(settingsPart("settings-row-text"))
			.children(
				h.span.attrs(settingsPart("settings-row-label")).children(extension.name),
				h.span
					.attrs(settingsPart("settings-row-detail"))
					.children(`Version ${extension.version}${extensionEngines(extension)}`),
			),
		h.div.attrs(settingsPart("settings-row-control")).children(
			h.span.attrs(settingsPart("settings-row-detail")).children("In address bar"),
			Switch(
				h,
				`Show ${extension.name} in the address bar`,
				extension.pinned,
				ExtensionsMessage.ClickedExtensionPin({ id: extension.id }),
			),
			removing === extension.id
				? h.span.attrs(settingsPart("settings-confirm")).children(
						h.button
							.attrs(settingsPart("settings-button", { danger: true }))
							.on("click", ExtensionsMessage.ClickedConfirmRemove({ id: extension.id }))
							.children("Remove"),
						h.button
							.attrs(settingsPart("settings-button", { quiet: true }))
							.on("click", ExtensionsMessage.ClickedCancelRemove())
							.children("Keep"),
					)
				: h.button
						.attrs(settingsPart("settings-icon-button"))
						.attrs({
							"aria-label": `Remove ${extension.name}`,
							title: `Remove ${extension.name}`,
						})
						.on("click", ExtensionsMessage.ClickedRemoveExtension({ id: extension.id }))
						.children(Icon(h, "close")),
		),
	)

/** How an install note reads: under way, refused, ready, or already done. */
type InstallTone = "busy" | "error" | "ready" | "done"

/** What the field under the store's card says about what was typed, or how the install goes. */
const installNote = (browser: BrowserState, input: string): { text: string; tone: InstallTone } | null => {
	const install = browser.extensionInstall
	if (install !== null)
		return ExtensionInstall.match(install, {
			Installing: () => ({ text: "Installing from the Chrome Web Store…", tone: "busy" as const }),
			Failed: ({ message }) => ({ text: `Could not install it: ${message}`, tone: "error" as const }),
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
	return h.li.attrs(settingsPart("settings-popular")).children(
		LetterTile(h, pick.name, pick.tint),
		h.div
			.attrs(settingsPart("settings-row-text"))
			.children(
				h.span.attrs(settingsPart("settings-row-label")).children(pick.name),
				h.span.attrs(settingsPart("settings-row-detail")).children(pick.blurb),
			),
		installed
			? h.span.attrs(settingsPart("settings-status")).children(Icon(h, "check"), "Added")
			: h.button
					.attrs(settingsPart("settings-button"))
					.disabled(busy)
					.attr("aria-label", `Install ${pick.name}`)
					.on("click", ExtensionsMessage.ClickedInstallPopular({ id: pick.id }))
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
	return h.div
		.class("mod-editor")
		.attrs(settingsPart("settings-card"))
		.children(
			h.div
				.attrs(settingsPart("settings-row-control"))
				.children(h.span.attrs(settingsPart("settings-row-text")).children("Manifest JSON")),
			h.textarea
				.class("boost-code-field")
				.attrs({
					"aria-label": "Bark mod manifest",
					spellcheck: "false",
					autocomplete: "off",
					placeholder: "Paste a Bark mod manifest from your agent or write your own",
				})
				.value(draft)
				.on("input", ({ value }) => ExtensionsMessage.EditedMod({ value })),
			draft !== "" &&
				h.span
					.attrs(
						settingsPart("settings-row-detail", { note: true, "tone-error": problem !== null }),
					)
					.attr("role", "status")
					.children(problem ?? (manifest && modDetails(manifest))),
			!problem &&
				replacing?.manifest.ui?.state === "profile" &&
				h.span
					.attrs(settingsPart("settings-row-detail"))
					.children(
						manifest?.ui?.state === "profile"
							? "The replacement can read this mod’s saved data."
							: "Replacing this mod will clear its saved data.",
					),
			h.div.attrs(settingsPart("settings-row-control")).children(
				h.button
					.attrs(settingsPart("settings-button", { quiet: true }))
					.on("click", ExtensionsMessage.EditedMod({ value: null }))
					.children("Cancel"),
				h.button
					.attrs(settingsPart("settings-button", { primary: true }))
					.disabled(problem !== null)
					.on("click", ExtensionsMessage.ClickedSaveMod())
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

const Mods = (h: H, browser: BrowserState, model: ExtensionsModel) => {
	const profile = browser.activeProfileId
	return h.section
		.class("mod-settings")
		.attrs(settingsPart("settings-group"))
		.children(
			h.h3.attrs(settingsPart("settings-group-title")).children("Installed Bark mods"),
			browser.mods.length === 0 &&
				h.div
					.class("mod-empty")
					.attrs(settingsPart("settings-empty"))
					.children(
						Icon(h, "puzzle"),
						h.span.children("Add a mod to customize this profile."),
						h.button
							.attrs(settingsPart("settings-button"))
							.on("click", ExtensionsMessage.ChangedExtensionPage({ page: "Store" }))
							.children("Browse Bark Store"),
					),
			h.div.attrs(settingsPart("settings-card")).children(
				browser.mods.map((mod) => {
					const { manifest, enabled } = mod
					const control = providerControl(mod)
					const id = manifest.id
					const removing = model.removing === `mod:${id}`
					const listing = listingFor(id)
					return h.div.attrs(settingsPart("settings-row")).children(
						listing
							? h.span
									.attrs(settingsPart("settings-tile", undefined, { tint: listing.tint }))
									.children(Icon(h, listing.glyph))
							: LetterTile(h, manifest.name, tintOf(id)),
						h.div.attrs(settingsPart("settings-row-text")).children(
							h.span.attrs(settingsPart("settings-row-label")).children(manifest.name),
							h.span
								.attrs(settingsPart("settings-row-detail"))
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
												"aria-pressed": ariaFlag(visible),
												"aria-label": surfaceNames[surface] + " for " + manifest.name,
												title: (visible ? "Hide " : "Show ") + surfaceNames[surface],
											})
											.on(
												"click",
												ExtensionsMessage.ToggledSurface({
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
						h.div.attrs(settingsPart("settings-row-control")).children(
							removing
								? h.span.attrs(settingsPart("settings-confirm")).children(
										h.button
											.attrs(settingsPart("settings-button", { danger: true }))
											.on("click", ExtensionsMessage.RemovedMod({ profile, id }))
											.children("Remove"),
										h.button
											.attrs(settingsPart("settings-button", { quiet: true }))
											.on("click", ExtensionsMessage.ClickedCancelRemove())
											.children("Keep"),
									)
								: [
										Switch(
											h,
											`Enable ${manifest.name}`,
											enabled,
											ExtensionsMessage.ToggledMod({ profile, id, enabled: !enabled }),
										),
										control?.action
											? h.button
													.attrs(settingsPart("settings-button"))
													.on(
														"click",
														ExtensionsMessage.ClickedProvider({
															profile,
															id,
															action: control.action,
														}),
													)
													.children(control.action === "Open" ? "Open" : "Install…")
											: manifest.provider
												? null
												: h.button
														.attrs(
															settingsPart("settings-button", { quiet: true }),
														)
														.on(
															"click",
															ExtensionsMessage.EditedMod({
																value: JSON.stringify(manifest, null, 2),
															}),
														)
														.children("Edit"),
										h.button
											.attrs(settingsPart("settings-icon-button"))
											.attrs({
												"aria-label": `Remove ${manifest.name}`,
												title: "Remove mod",
											})
											.on(
												"click",
												ExtensionsMessage.ClickedRemoveExtension({ id: `mod:${id}` }),
											)
											.children(Icon(h, "close")),
									],
						),
					)
				}),
			),
		)
}

const ExtensionTabs = (h: H, browser: BrowserState, model: ExtensionsModel) =>
	h.div.class("mod-tabs").children(
		Segmented<typeof ExtensionsMessage.Type, typeof ExtensionPage.Type>(
			h,
			"Extension source",
			[
				{ value: "Store", label: "Bark Store", glyph: "puzzle" },
				{ value: "Library", label: `Installed · ${browser.mods.length}` },
				// A host without Chrome extensions has only Bark's mods to show.
				...(supports(browser, "Extensions") ? [{ value: "Chrome" as const, label: "Chrome" }] : []),
			],
			model.extensionPage,
			(page) => ExtensionsMessage.ChangedExtensionPage({ page }),
		),
		model.extensionPage !== "Chrome" &&
			h.button
				.class("mod-custom")
				.attrs(settingsPart("settings-button"))
				.on("click", ExtensionsMessage.EditedMod({ value: "" }))
				.children(Icon(h, "code"), "Custom mod"),
	)

const Store = (h: H, browser: BrowserState, model: ExtensionsModel) => {
	const listings = searchStore(model.storeQuery)
	return h.section.class("mod-settings").children(
		h.label
			.class("mod-search")
			.attrs(settingsPart("settings-store-field"))
			.children(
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
					.on("input", ({ value }) => ExtensionsMessage.SearchedMods({ value })),
				model.storeQuery !== "" &&
					h.button
						.attrs(settingsPart("settings-icon-button"))
						.attr("aria-label", "Clear search")
						.on("click", ExtensionsMessage.SearchedMods({ value: "" }))
						.children(Icon(h, "close")),
			),
		h.div
			.class("mod-section-line")
			.children(
				h.h3
					.attrs(settingsPart("settings-group-title"))
					.children(model.storeQuery.trim() ? "Search results" : "Made for Bark"),
				h.span.children("No Chrome extensions required"),
			),
		listings.length === 0
			? h.div
					.attrs(settingsPart("settings-empty"))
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
									? ExtensionsMessage.ChangedExtensionPage({ page: "Library" })
									: ExtensionsMessage.ViewedListing({ id: manifest.id }),
							)
							.children(
								h.span
									.attrs(settingsPart("settings-tile", undefined, { tint }))
									.children(Icon(h, glyph)),
								h.span
									.class("mod-copy")
									.children(
										h.span.class("mod-name").children(manifest.name),
										h.span.attrs(settingsPart("settings-row-detail")).children(summary),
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

const StoreDetail = (h: H, browser: BrowserState, model: ExtensionsModel) => {
	const listing = listingFor(model.listing)
	const manifest = storeManifest(model.listing, model.modHost)
	if (!listing || !manifest) return null
	const problem = modProblem(manifest)
	const profile = activeProfileOf(browser)
	const installed = browser.mods.some((mod) => mod.manifest.id === manifest.id)
	return h.section.class("mod-settings").children(
		h.button
			.class("mod-back")
			.attrs(settingsPart("settings-button", { quiet: true }))
			.on("click", ExtensionsMessage.ViewedListing({ id: null }))
			.children(Icon(h, "chevron-left"), "Bark Store"),
		h.div
			.class("mod-detail")
			.attrs(settingsPart("settings-card"))
			.children(
				h.div.attrs(settingsPart("settings-store-head")).children(
					h.span
						.attrs(settingsPart("settings-tile", { large: true }, { tint: listing.tint }))
						.children(Icon(h, listing.glyph)),
					h.div
						.attrs(settingsPart("settings-store-text"))
						.children(
							h.h3.attrs(settingsPart("settings-store-title")).children(manifest.name),
							h.span
								.attrs(settingsPart("settings-row-detail"))
								.children(`For ${profile?.name ?? "this profile"} · By Bark`),
						),
					h.button
						.attrs(settingsPart("settings-button", { primary: true }))
						.disabled(problem !== null || installed)
						.on(
							"click",
							ExtensionsMessage.InstalledListing({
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
						h.span.attrs(settingsPart("settings-store-field")).children(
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
								.on("input", ({ value }) => ExtensionsMessage.ChangedModHost({ value })),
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
						.attrs(settingsPart("settings-row-detail"))
						.children(
							"Page scripts run when a document opens. Reload open pages after disabling to clear their changes.",
						),
				h.button
					.class("mod-source")
					.attrs(settingsPart("settings-button"))
					.disabled(problem !== null || installed)
					.on("click", ExtensionsMessage.EditedMod({ value: JSON.stringify(manifest, null, 2) }))
					.children(Icon(h, "code"), "Review or edit manifest"),
			),
	)
}

const Extensions = (h: H, browser: BrowserState, model: ExtensionsModel) => {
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

const ChromeExtensions = (h: H, browser: BrowserState, model: ExtensionsModel) => {
	if (!supports(browser, "Extensions"))
		return [h.p.children("Chrome extensions aren’t available in this version of Bark yet.")]
	const profile = activeProfileOf(browser)
	const note = installNote(browser, model.extensionInput)
	const typedId = extensionIdOf(model.extensionInput)
	const busy = ExtensionInstall.guards.Installing(browser.extensionInstall)
	return [
		h.div.attrs(settingsPart("settings-store")).children(
			h.div.attrs(settingsPart("settings-store-head")).children(
				h.span
					.attrs(settingsPart("settings-tile", { large: true }, { tint: "green" }))
					.children(Icon(h, "puzzle")),
				h.div
					.attrs(settingsPart("settings-store-text"))
					.children(
						h.span.attrs(settingsPart("settings-store-title")).children("Add extensions"),
						h.span
							.attrs(settingsPart("settings-store-detail"))
							.children(
								profile?.private === true
									? "Extensions added here are removed when you close the Private profile."
									: `Chrome extensions will be added to ${profile?.name ?? "this profile"}.`,
							),
					),
				h.button
					.attrs(settingsPart("settings-button", { primary: true }))
					.on("click", ExtensionsMessage.ClickedWebStore())
					.children("Open Chrome Web Store"),
			),
			h.label.attrs(settingsPart("settings-store-field")).children(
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
					.on("input", ({ value }) => ExtensionsMessage.UpdatedExtensionInput({ value }))
					.on("keydown", ({ key, composing }) =>
						key === "Enter" && !composing
							? ExtensionsMessage.PressedExtensionInputEnter()
							: undefined,
					),
				h.button
					.attrs(settingsPart("settings-button", { primary: true }))
					.disabled(
						typedId === null || busy || browser.extensions.some((each) => each.id === typedId),
					)
					.on("click", ExtensionsMessage.ClickedInstallTyped())
					.children(busy ? "Installing…" : "Install"),
			),
			note === null
				? null
				: h.p
						.attrs(
							settingsPart("settings-store-note", {
								"tone-error": note.tone === "error",
								"tone-ready": note.tone === "ready",
								"tone-done": note.tone === "done",
							}),
						)
						.attr("role", "status")
						.children(note.text),
		),
		profile?.private !== true &&
			!browser.mods.some((mod) => mod.manifest.provider) &&
			h.div.class("mod-companion").children(
				Icon(h, "key"),
				h.span
					.attrs(settingsPart("settings-row-text"))
					.children(
						h.span.attrs(settingsPart("settings-row-label")).children("1Password shortcut"),
						h.span
							.attrs(settingsPart("settings-row-detail"))
							.children("Requires the Chrome extension."),
					),
				h.button
					.attrs(settingsPart("settings-button"))
					.on(
						"click",
						ExtensionsMessage.EditedMod({ value: JSON.stringify(ONE_PASSWORD_MOD, null, 2) }),
					)
					.children("Add shortcut…"),
			),
		h.section
			.attrs(settingsPart("settings-group"))
			.children(
				h.h3
					.attrs(settingsPart("settings-group-title"))
					.children(
						browser.extensions.length === 0
							? "Installed"
							: `Installed · ${browser.extensions.length}`,
					),
				browser.extensions.length === 0
					? h.div
							.attrs(settingsPart("settings-empty"))
							.children("Extensions you install will appear here.")
					: h.div
							.attrs(settingsPart("settings-card"))
							.children(
								browser.extensions.map((extension) =>
									ExtensionRow(h, extension, model.removing),
								),
							),
				browser.extensions.some((each) => running(each).length > 1) &&
					h.p
						.attrs(settingsPart("settings-store-note"))
						.children("Extension settings can differ between engines."),
				browser.extensions.some(
					(each) =>
						each.id === UBLOCK_LITE &&
						running(each).some((runtime) => runtime.engine === "WebKit"),
				) &&
					h.p
						.attrs(settingsPart("settings-store-note"))
						.children(
							"On startup, WebKit may load pages before uBlock Origin Lite starts blocking.",
						),
			),
		h.section.attrs(settingsPart("settings-group")).children(
			h.h3.attrs(settingsPart("settings-group-title")).children("Popular"),
			h.ul
				.attrs(settingsPart("settings-popular-grid"))
				.attr("aria-label", "Popular extensions")
				.children(POPULAR_EXTENSIONS.map((pick) => PopularCard(h, browser, pick))),
		),
	]
}

export const ExtensionsSettings = ExtensionsDef.make({
	init: () => ({ extensionInput: "", ...storeDefaults, removing: null }),
	update: {
		Signaled: ($, { signal }) =>
			SheetSignal.match(signal, {
				OpenedSheet: () => evolve($, { ...storeDefaults, removing: null }),
				ClosedSheet: () => $.model,
				SwitchedProfile: () => evolve($, { ...storeDefaults, removing: null, extensionInput: "" }),
				// What was pasted is cleared once its extension is in.
				ReceivedExtensions: ({ ids }) => {
					const typed = extensionIdOf($.model.extensionInput)
					return typed !== null && ids.includes(typed) ? $.evolve({ extensionInput: "" }) : $.model
				},
				PressedEscape: ({ page }) => {
					const patch = page === "Extensions" ? escaped($.model) : null
					return patch === null ? $.model : evolve($, patch)
				},
			}),
		ChangedExtensionPage: ($, { page }) =>
			evolve($, { ...storeDefaults, extensionPage: page, removing: null }),
		SearchedMods: ($, { value }) => evolve($, { storeQuery: value }),
		ViewedListing: ($, { id }) => {
			const browser = $.props
			const url = browser.tabs.find((tab) => tab.id === browser.activeTabId)?.url
			return evolve($, { listing: id, modHost: url ? (boostHostOf(url) ?? "") : "", removing: null })
		},
		ChangedModHost: ($, { value }) => $.evolve({ modHost: value }),
		InstalledListing: ($, { id, profile }) => {
			const browser = $.props
			const manifest = storeManifest(id, $.model.modHost)
			if (
				browser.activeProfileId !== profile ||
				activeProfileOf(browser)?.private ||
				id !== $.model.listing ||
				!manifest ||
				modProblem(manifest) ||
				browser.mods.some((mod) => mod.manifest.id === id)
			)
				return $.model
			return evolve($, { ...storeDefaults, extensionPage: "Library" }).run(
				send(ShellCommand.cases.SaveMod.make({ profile, manifest })),
			)
		},
		EditedMod: ($, { value }) => evolve($, { modDraft: value, removing: null }),
		ClickedProvider: ($, { profile, id, action }) =>
			$.run(send(ShellCommand.cases.UseModProvider.make({ profile, id, action }))),
		ClickedSaveMod: ($) => {
			const profile = $.props.activeProfileId
			const result = parseMod($.model.modDraft)
			if (Result.isFailure(result) || modProblem(result.success)) return $.model
			return evolve($, { ...storeDefaults, extensionPage: "Library" }).run(
				send(ShellCommand.cases.SaveMod.make({ profile, manifest: result.success })),
			)
		},
		ToggledSurface: ($, { profile, id, surface, visible }) =>
			$.run(send(ShellCommand.cases.SetModSurface.make({ profile, id, surface, visible }))),
		ToggledMod: ($, { profile, id, enabled }) =>
			$.run(send(ShellCommand.cases.SetModEnabled.make({ profile, id, enabled }))),
		RemovedMod: ($, { profile, id }) =>
			evolve($, { removing: null, modDraft: null }).run(
				send(ShellCommand.cases.RemoveMod.make({ profile, id })),
			),
		UpdatedExtensionInput: ($, { value }) => $.evolve({ extensionInput: value }),
		PressedExtensionInputEnter: ($) => {
			const install = installTyped($.props, $.model)
			return install === null ? $.model : $.run(install)
		},
		ClickedInstallTyped: ($) => {
			const install = installTyped($.props, $.model)
			return install === null ? $.model : $.run(install)
		},
		ClickedInstallPopular: ($, { id }) => $.run(send(ShellCommand.cases.InstallExtension.make({ id }))),
		ClickedWebStore: ($) =>
			$.run(send(ShellCommand.cases.OpenTab.make({ input: WEB_STORE_URL }))).run(closeOverlay),
		ClickedRemoveExtension: ($, { id }) => evolve($, { removing: id }),
		ClickedConfirmRemove: ($, { id }) =>
			evolve($, { removing: null }).run(send(ShellCommand.cases.UninstallExtension.make({ id }))),
		ClickedCancelRemove: ($) => evolve($, { removing: null }),
		ClickedExtensionPin: ($, { id }) =>
			$.run(send(ShellCommand.cases.ToggleExtensionPinned.make({ id }))),
	},
	subscriptions: () => [sheetSignals((signal) => ExtensionsMessage.Signaled({ signal }))],
	view: (h, model) => Page(h).children(Extensions(h, h.props, model)),
}).pipe(Component.provide(SendShellCommand.layer))
