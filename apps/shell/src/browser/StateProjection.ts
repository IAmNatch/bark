/**
 * Read-model projection & UI state publisher: assembles `BrowserState` and `agentState` from the
 * underlying services, diffs and sends updates to every UI/toolbar/mod view (`makeUiUpdates`), and
 * streams palette history & learned picks when the palette opens.
 */
import { describe as describePinned } from "@bark/browser-state/pinned"
import type { Placed } from "@bark/browser-state/tabs"
import type { Page } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import {
	type ActionId,
	type BrowserState,
	Channel,
	type FolderId,
	History as HistorySchema,
	type HistoryEntry,
	type KeyBindings,
	modCommand,
	NO_KEY_BINDINGS,
	Overlay,
	PaletteMemory,
	type Tab,
} from "@bark/protocol"
import { Context, Effect, Layer, Schema } from "effect"
import { ArchiveStore } from "../archive.ts"
import { ContentBlocking } from "../blocking/content-blocking.ts"
import { live, nameOf, type OpenTab, type Profile, titleOf, urlOf } from "../browser-model.ts"
import { squarePage, windowButtonsOf } from "../layout.ts"
import { withProviderState } from "../mod-provider.ts"
import { atPin } from "../pinned-page.ts"
import { agentView } from "../private.ts"
import { Telemetry } from "../telemetry.ts"
import { activeTheme, allThemes } from "../themes.ts"
import { makeUiUpdates } from "../ui-updates.ts"
import { Updater } from "../updater.ts"
import { updatedCardOf } from "../updates.ts"
import { BrowserPrefs } from "./BrowserPrefs.ts"
import { BrowserRuntime } from "./BrowserRuntime.ts"
import { ExtensionsAndMods } from "./ExtensionsAndMods.ts"
import { HistoryAndAgent } from "./HistoryAndAgent.ts"
import { PageLifecycle } from "./PageLifecycle.ts"
import { ProfileRegistry } from "./ProfileRegistry.ts"
import { SecondaryWindows } from "./SecondaryWindows.ts"
import { SiteControls } from "./SiteControls.ts"
import { TabStore } from "./TabStore.ts"
import { WindowChrome } from "./WindowChrome.ts"

const encodeHistory = Schema.encodeSync(HistorySchema)
const encodePaletteMemory = Schema.encodeSync(PaletteMemory)
const showsArchive = Overlay.isAnyOf(["Archive", "Palette"])

interface StateProjectionHooks {
	readonly keyBindings?: () => KeyBindings
	readonly recordingShortcut?: () => ActionId | null
	readonly bindSplitKeys?: () => void
}

interface MutableProjectionHooks {
	keyBindings: () => KeyBindings
	recordingShortcut: () => ActionId | null
	bindSplitKeys: () => void
}

export class StateProjection extends Context.Service<StateProjection>()("bark/browser/StateProjection", {
	make: Effect.gen(function* () {
		const runtime = yield* BrowserRuntime
		const browserPrefs = yield* BrowserPrefs
		const chrome = yield* WindowChrome
		const profileRegistry = yield* ProfileRegistry
		const tabStore = yield* TabStore
		const pageLifecycle = yield* PageLifecycle
		const secondaryWindows = yield* SecondaryWindows
		const siteControls = yield* SiteControls
		const extensionsAndMods = yield* ExtensionsAndMods
		const historyAndAgent = yield* HistoryAndAgent
		const desktop = yield* Desktop
		const archiveStore = yield* ArchiveStore
		const updater = yield* Updater
		const telemetry = yield* Telemetry
		const blocking = yield* ContentBlocking

		const { unsupported, tearingDown } = runtime
		const { drawnButtons, prefs, appearance } = browserPrefs
		const { window, ui, overlayView, icons, iconUrl, extensionIcon, toasts, overlays, menus } = chrome
		const { profiles, current, themeStore } = profileRegistry
		const {
			tabs,
			groups,
			pinnedFolders,
			floatingSidebar,
			splitView,
			shownOrder,
			sharedGrid,
			pageCanGoBack,
			backStepOf,
			settleFolderPreview,
		} = tabStore
		const { certificateErrorOf, tintOf, enginePromptState, trialState } = pageLifecycle
		const {
			extensionPopups,
			littleArcs,
			modWindows,
			linkRouting,
			peekShown,
			sidePanelShown,
			linkPreviewShown,
			littleArcOf,
		} = secondaryWindows
		const { sitePermissions, signInShown, activeSite, nowPlaying, downloads } = siteControls
		const { sendPageMenus } = extensionsAndMods
		const { agent, arcImport, chromiumImport, shownArcImport, browserSync, isDefaultBrowser } =
			historyAndAgent

		const hooks: MutableProjectionHooks = {
			keyBindings: () => NO_KEY_BINDINGS,
			recordingShortcut: () => null,
			bindSplitKeys: () => {},
		}
		const REQUIRED_HOOKS: ReadonlyArray<keyof StateProjectionHooks> = [
			"keyBindings",
			"recordingShortcut",
			"bindSplitKeys",
		]
		const registered = new Set<string>()
		const registerHooks = (next: StateProjectionHooks) => {
			for (const [key, value] of Object.entries(next)) if (value !== undefined) registered.add(key)
			if (next.keyBindings) hooks.keyBindings = next.keyBindings
			if (next.recordingShortcut) hooks.recordingShortcut = next.recordingShortcut
			if (next.bindSplitKeys) hooks.bindSplitKeys = next.bindSplitKeys
		}
		const verifyHooks = () => {
			const missing = REQUIRED_HOOKS.filter((name) => !registered.has(name))
			if (missing.length > 0)
				throw new Error(`StateProjection missing required hooks: ${missing.join(", ")}`)
		}

		const tabOf = ({ id, zone }: Placed, open: OpenTab, folder: FolderId | null): Tab => {
			const contents = live(open)
			return {
				id,
				url: urlOf(open),
				title: titleOf(open),
				zone,
				...(open.favoriteKey && { favoriteKey: open.favoriteKey }),
				...(open.shared && { sharedFrom: open.shared.from }),
				folder,
				favicon: iconUrl(open.favicon, open.profile.session),
				tint: zone === "Favorite" ? tintOf(open) : null,
				color: open.color,
				loading: contents?.isLoading() ?? false,
				canGoBack: backStepOf(open, pageCanGoBack(open)) !== "None",
				canGoForward:
					contents?.canGoForward() ??
					(open.history !== null && open.history.index < open.history.entries.length - 1),
				audible: contents?.isAudible() ?? false,
				muted: contents?.isMuted() ?? false,
				problem: open.problem,
				waking: open.waking !== null,
				asleep: contents === undefined,
				snapshot: open.waking?.snapshot ?? null,
				certificateError: certificateErrorOf(urlOf(open)),
				name: nameOf(open, zone),
				pin:
					zone === "Today" || open.pin === null
						? null
						: {
								url: open.pin.url,
								title: open.pin.title,
								favicon: iconUrl(open.pin.favicon, open.profile.session),
							},
				away: zone !== "Today" && !atPin(open.pin, urlOf(open)),
				lastShown: open.unseen ? 0 : open.lastShown,
			}
		}

		const tabsOf = (owner: Profile, favoritesOnly = false) => {
			const folderOf = favoritesOnly ? undefined : describePinned(owner.pinnedTree, owner.id).folderOf
			return shownOrder(owner).flatMap((placed) => {
				if (favoritesOnly && placed.zone !== "Favorite") return []
				const open = tabs.get(placed.id)
				return open === undefined ? [] : [tabOf(placed, open, folderOf?.get(placed.id) ?? null)]
			})
		}

		const archiveShown = () => {
			const cur = current()
			const { after, littleAfter, tabs: archived } = archiveStore.of(cur.id)
			const shown = overlays.current()
			const showing = shown !== null && showsArchive(shown)
			return {
				after,
				littleAfter,
				tabs: showing
					? archived.map((tab) => ({ ...tab, favicon: iconUrl(tab.favicon, cur.session) }))
					: [],
			}
		}

		const state = (): BrowserState => {
			const cur = current()
			return {
				...trialState(),
				...(overlays.current()?._tag === "Settings" && {
					websiteStorage: {
						locations: cur.session.websiteStorage.inventory(),
						mirrorBytes: cur.session.websiteStorage.usage(),
						budget: cur.session.websiteStorage.budget.profileBytes,
					},
				}),
				sync: browserSync.status(),
				profiles: profiles.map((each, index) => ({
					id: each.id,
					name: each.name,
					themeId: each.themeId,
					icon: each.icon,
					tabs:
						each !== cur &&
						(Math.abs(index - profiles.indexOf(cur)) <= 1 || each === tabStore.draggedFrom())
							? tabsOf(each)
							: each !== cur && prefs().shareFavorites && !each.private
								? tabsOf(each, true)
								: [],
					activeTabId: each.activeTabId,
					private: each.private,
					pinnedCollapsed: each.pinnedCollapsed,
				})),
				activeProfileId: cur.id,
				mods: withProviderState(cur.mods.views(), cur.session.extensions, cur.extensionInstall),
				tabs: tabsOf(cur),
				activeTabId: cur.activeTabId,
				openedBehind: tabStore.openedBehind()?.id ?? null,
				sidebarVisible: prefs().sidebarVisible,
				sidebarFloating: floatingSidebar.floating(),
				sidebarFloats: desktop.floatsSidebar,
				extensionPopupShown: extensionPopups.view() !== undefined,
				pageSquare: squarePage(window.isFullScreen(), prefs().sidebarVisible),
				pageFullScreen: chrome.fullScreenTab() !== null,
				windowKey: chrome.windowKey(),
				sidebarWidth: prefs().sidebarWidth,
				addressBar: prefs().addressBar,
				overlay: overlays.current(),
				site: activeSite(),
				prompt: sitePermissions.shown(),
				signIn: signInShown(),
				...enginePromptState(),
				extensions: cur.session.extensions.list().map(({ id, name, version, runtimes }) => {
					const badge = cur.session.extensions.badge?.(id)
					const icon = extensionIcon(cur.session.extensions, id, version)
					return {
						id,
						name,
						version,
						pinned: cur.pinned.has(id),
						...(runtimes && { runtimes }),
						...(badge !== undefined && { badge }),
						...(icon !== undefined && { icon }),
					}
				}),
				extensionInstall: cur.extensionInstall,
				downloads: downloads.list(),
				...(unsupported.length > 0 && { unsupported }),
				themes: allThemes(themeStore.current()),
				themeId: activeTheme(themeStore.current()).id,
				appearance: appearance(),
				arcImport: shownArcImport(arcImport.progress()),
				chromiumImport: chromiumImport.progress(),
				groups: groups.shown(),
				liveFolders: profiles.flatMap((each) =>
					each.liveFolders.map((folder) => ({ ...folder, profile: each.id })),
				),
				archive: archiveShown(),
				closedTabs: cur.closed.length,
				folders: profiles.flatMap((each) => describePinned(each.pinnedTree, each.id).folders),
				renamingFolder: pinnedFolders.renaming(),
				renamingTab: tabStore.renamingTab(),
				splits: profiles.flatMap((each) => each.splits),
				agent: agent(),
				nowPlaying: nowPlaying(),
				peek: peekShown(),
				linkPreview: linkPreviewShown(),
				sidePanel: sidePanelShown(),
				menu: menus.current(),
				littleArcs: [...littleArcs.values()].map(littleArcOf),
				defaultBrowser: isDefaultBrowser(),
				defaultBrowserRoute: desktop.defaultBrowserRoute,
				update: updater.state(),
				updatedCard: updatedCardOf(prefs()),
				betaUpdates: prefs().betaUpdates,
				usageSharing: telemetry.enabled(),
				usageAsked: telemetry.asked(),
				contentBlocking: blocking.state(),
				windowOpacity: prefs().windowOpacity,
				windowTranslucency: window.translucency(),
				confirmQuit: prefs().confirmQuit,
				shareFavorites: prefs().shareFavorites,
				...(prefs().shareFavorites && { sharedFavoriteOrder: sharedGrid().map((open) => open.id) }),
				memorySaver: prefs().memorySaver,
				searchEngine: prefs().searchEngine,
				siteSearches: prefs().siteSearches,
				linkRouting: linkRouting.current(),
				searchSuggestions: prefs().searchSuggestions,
				appIcon: prefs().appIcon,
				keyBindings: hooks.keyBindings(),
				recordingShortcut: hooks.recordingShortcut(),
				darkenInDarkAppearance: prefs().darkenInDarkAppearance,
				toast: overlays.fits() === "Toast" ? toasts.current() : null,
				platform: desktop.platform,
				revealLabel: desktop.revealLabel,
				windowButtons: windowButtonsOf({
					drawn: drawnButtons,
					shown: prefs().windowButtonsShown,
					fullScreen: window.isFullScreen(),
				}),
			}
		}

		const agentState = () =>
			agentView(state(), {
				tabs: new Set([...tabs.values()].flatMap((open) => (open.profile.private ? [open.id] : []))),
				downloads: downloads.privateIds(),
			})

		let sentHistory: ReadonlyArray<HistoryEntry> | null = null
		let sentPalette: PaletteMemory | null = null
		const updates = makeUiUpdates()

		let sending = false
		let pendingSend = false
		const sendState = () => {
			if (tearingDown()) return
			if (sending) {
				pendingSend = true
				return
			}
			sending = true
			try {
				do {
					pendingSend = false
					const cur = current()
					runtime.runBeforePublish()
					sendPageMenus()
					settleFolderPreview()
					splitView.tellLinks()
					hooks.bindSplitKeys()
					runtime.markPublished()
					const snapshot = state()
					icons.settle()

					if (Overlay.guards.Palette(overlays.current()) && sentHistory !== cur.history) {
						sentHistory = cur.history
						overlayView.page.send(Channel.history, encodeHistory(cur.history))
					}
					if (Overlay.guards.Palette(overlays.current()) && sentPalette !== cur.palette) {
						sentPalette = cur.palette
						overlayView.page.send(Channel.paletteMemory, encodePaletteMemory(cur.palette))
					}
					const recipients = new Map<Profile, Page[]>([[cur, [ui.page, overlayView.page]]])
					const add = (owner: Profile, page: Page) => {
						const pages = recipients.get(owner)
						if (pages) pages.push(page)
						else recipients.set(owner, [page])
					}
					for (const { toolbar, owner } of littleArcs.values()) add(owner, toolbar.page)
					const staleModWindows: Array<() => void> = []
					for (const [page, panel] of modWindows) {
						if (!modCommand(panel.owner.mods.find(panel.id), panel.command)) {
							if (!panel.window.isDestroyed()) staleModWindows.push(() => panel.window.close())
						} else if (!page.isDestroyed()) add(panel.owner, page)
					}
					for (const [owner, pages] of recipients)
						updates.send(
							pages,
							owner === cur
								? snapshot
								: {
										...snapshot,
										activeProfileId: owner.id,
										themeId: owner.themeId,
										extensionInstall: owner.extensionInstall,
										mods: withProviderState(
											owner.mods.views(),
											owner.session.extensions,
											owner.extensionInstall,
										),
									},
						)
					for (const closeStale of staleModWindows) closeStale()
					runtime.notifyChange()
				} while (pendingSend && !tearingDown())
			} finally {
				sending = false
			}
		}

		runtime.setPublisher(sendState)

		const resetPage = (page: Page) => {
			updates.reset(page)
			if (page === overlayView.page) {
				sentHistory = null
				sentPalette = null
			}
		}

		return {
			registerHooks,
			verifyHooks,
			state,
			agentState,
			sendState,
			resetPage,
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
