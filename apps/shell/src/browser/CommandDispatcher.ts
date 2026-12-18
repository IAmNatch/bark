/**
 * Command, action, shortcut, menu, and quit dispatcher: owns `shortcuts`, `tabMenus`, `makeQuit`,
 * `run(ShellCommand)`, `runUserAction`, `runAction`, `runPageAction`, and `runFootAction`.
 */
import { keptSearchEngine } from "@bark/browser-state/layout-prefs"
import { type Page, WindowHost } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import {
	actionAvailable,
	type ActionId,
	actionSupported,
	addedSiteSearch,
	clampWindowOpacity,
	clearedToday,
	DEFAULT_THEME_ID,
	learnPick,
	modCommand,
	noteActionUse,
	Overlay,
	PalettePick,
	PRIVACY_URL,
	removedSiteSearch,
	ShellCommand,
	SIDEBAR_WIDTH,
	updateBusy,
} from "@bark/protocol"
import { Context, Effect, Layer, Match, Option, Schema } from "effect"
import { constVoid } from "effect/Function"
import { ContentBlocking } from "../blocking/content-blocking.ts"
import { live, type Profile, titleOf, urlOf } from "../browser-model.ts"
import { clickExtensionButton } from "../extension-button.ts"
import { Haptics } from "../haptics.ts"
import { markdownLink } from "../markdown.ts"
import { togglePictureInPicture } from "../media.ts"
import { providerTarget } from "../mod-provider.ts"
import { pasteLine } from "../paste-and-go.ts"
import { originOf } from "../permissions.ts"
import { samePage } from "../pinned-page.ts"
import { makeQuit } from "../quit.ts"
import { Telemetry } from "../telemetry.ts"
import { deleteTheme, editActiveTheme, selectTheme, setActiveThemeMode } from "../themes.ts"
import { Updater } from "../updater.ts"
import { updatedCardUrl } from "../updates.ts"
import { type ActionSource, actionUsage } from "../usage.ts"
import { BrowserPrefs } from "./BrowserPrefs.ts"
import { BrowserRuntime } from "./BrowserRuntime.ts"
import { ExtensionsAndMods } from "./ExtensionsAndMods.ts"
import { HistoryAndAgent } from "./HistoryAndAgent.ts"
import { PageLifecycle } from "./PageLifecycle.ts"
import { ProfileRegistry } from "./ProfileRegistry.ts"
import { SecondaryWindows } from "./SecondaryWindows.ts"
import { makeShortcuts } from "./shortcuts.ts"
import { SiteControls } from "./SiteControls.ts"
import { StateProjection } from "./StateProjection.ts"
import { makeTabMenus } from "./tab-menus.ts"
import { TabStore } from "./TabStore.ts"
import { TOAST_MS } from "./toast.ts"
import { WindowChrome } from "./WindowChrome.ts"

const WEB_STORE_URL = "https://chromewebstore.google.com/category/extensions"

const PageAction = Schema.Literals([
	"CloseTab",
	"CopyUrl",
	"CopyMarkdownUrl",
	"Reload",
	"ReloadWithoutCache",
	"ClearCacheAndReload",
	"GoBack",
	"GoForward",
	"ZoomIn",
	"ZoomOut",
	"ActualSize",
	"Print",
	"OpenDevTools",
])
type PageAction = typeof PageAction.Type
const isPageAction = Schema.is(PageAction)

export class CommandDispatcher extends Context.Service<CommandDispatcher>()(
	"bark/browser/CommandDispatcher",
	{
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
			const stateProjection = yield* StateProjection
			const desktop = yield* Desktop
			const windowHost = yield* WindowHost
			const haptics = yield* Haptics
			const telemetry = yield* Telemetry
			const blocking = yield* ContentBlocking
			const updater = yield* Updater

			const { engine, routes, tabEngines, clock, runFork, unsupported, cell, publish, tearingDown } =
				runtime
			const {
				savedBindings,
				prefs,
				saveLayout,
				changeLayout,
				resolve,
				appearance,
				showAppIcon,
				saveKeyBindings,
				newThemeId,
			} = browserPrefs
			const {
				window,
				ui,
				toasts,
				overlays,
				menus,
				startedIntro,
				openPalette,
				openedSettingsPage,
				takeOverlayKeyboard,
				notify,
			} = chrome
			const { profiles, current, profileOf, saveProfiles, themeStore, clearCache, lifecycle } =
				profileRegistry
			const {
				tabs,
				groups,
				pinnedFolders,
				tabPersistence,
				floatingSidebar,
				sidebar,
				splitView,
				switcher,
				placeOf,
				tabIdOf,
				shownTab,
				active,
				splitWith,
				isShown,
				forgetDrag,
				sharesFavorites,
				sharedGrid,
				favoriteKeyOf,
				goBackIn,
				openFolderPreview,
				openTab,
				reopenClosedTab,
				moveAcross,
				move,
				moveWithin,
				stopSharing,
				moveSharedFavorite,
				openSharedFavorite,
				renameTabLater,
				renameTab,
				selectTab,
				beginTabDrag,
				select,
				selectTabAt,
				selectProfileAt,
				selectProfile,
				stepProfile,
				goToPinnedPage,
				cycle,
				toggleActiveZone,
			} = tabStore
			const {
				askingToLeave,
				engineAsks,
				trialPage,
				openInOtherEngine,
				routeToChromium,
				toggleSiteEngine,
				closeAsking,
				letPagesGoForQuit,
				wake,
				switchPage,
			} = pageLifecycle
			const {
				floatingVideos,
				peekCard,
				littleArcWindows,
				littleArcs,
				modWindows,
				popOutMod,
				linkRouting,
				closeShownSidePanel,
			} = secondaryWindows
			const {
				siteDarkMode,
				sitePermissions,
				signIns,
				syncPrompt,
				openSiteControls,
				find,
				zoomSite,
				zoomShown,
				toggleSiteBlocking,
				toggleSiteMuted,
				mediaControls,
				downloadBucket,
				downloads,
				clearSiteData,
				shareSite,
				captureSite,
				sleepAndArchive,
			} = siteControls
			const {
				boostPages,
				liveFolderSync,
				activateExtension,
				toggleExtensionPinned,
				installExtensionFromSettings,
			} = extensionsAndMods
			const {
				toggleAgentControl,
				stopAgents,
				changePalette,
				showVisits,
				deleteHistoryEntry,
				clearBrowsingData,
				searchSuggestions,
				importRuns,
				feedbackSheet,
				makeDefaultBrowser,
				installCommandLineTool,
			} = historyAndAgent
			const { state } = stateProjection

			const { afterAskingAboutDownloads, guardDownloads, guardPages, requestQuit } = yield* makeQuit({
				window,
				arriving: () => downloads.arriving(),
				tearingDown,
				confirmQuit: () => prefs().confirmQuit,
				stopConfirmingQuit: () => void changeLayout({ confirmQuit: false }),
				hasPrivateProfile: () => profiles.some((each) => each.private),
				letPagesGo: Effect.suspend(() => letPagesGoForQuit),
				hasLivePages: () => [...tabs.values()].some((open) => live(open) !== undefined),
				askingToLeave,
			})

			const shortcuts = makeShortcuts({
				cell,
				initial: savedBindings,
				save: saveKeyBindings,
				unsupported,
				now: () => clock.currentTimeMillisUnsafe(),
				runFork,
				window: () => window,
				littleWindows: () => [...littleArcs.values()].map((little) => little.window),
				modWindows: () => [...modWindows.values()].map((panel) => panel.window),
				selectTabAt,
				selectProfileAt,
				focusPaneAt: (index) => splitView.focusPaneAt(index),
				splitShown: () => splitView.shown() !== undefined,
				openInLittleArc: () => {
					const url = active()?.url()
					if (!current().private && url && /^https?:/.test(url)) littleArcWindows.openLittleArc(url)
				},
				runAction: (id) => runUserAction(id, "Ui", true),
				switcherOpen: () => switcher.isOpen(),
				askingAgain: (keys) =>
					toasts.current()?.kind === "PressAgain" && toasts.current()?.keys === keys,
				hideToast: () => toasts.hide(),
				offerAgain: (keys, title) => {
					window.offerShortcut(keys, TOAST_MS)
					toasts.show("PressAgain", { keys, title })
				},
			})
			shortcuts.mainKeys()

			const tabMenus = makeTabMenus({
				tabs,
				profiles,
				current,
				active,
				showMenu: menus.show,
				closeOverlay: overlays.close,
				showToast: (kind) => toasts.show(kind),
				copy: (text) => desktop.writeText(text),
				runFork,
				publish,
				viewsSource: !unsupported.includes("ViewSource"),
				placeOf,
				splitWith,
				isShown,
				select,
				move,
				moveWithin,
				moveAcross,
				goToPinnedPage,
				sharesFavorites,
				movePinnedTab: (id, folder, index) => pinnedFolders.moveTab(id, folder, index),
				createFolder: pinnedFolders.create,
				folderOwner: pinnedFolders.ownerOf,
				renameFolderLater: pinnedFolders.renameLater,
				toggleFolderCollapsed: pinnedFolders.toggleCollapsed,
				removeFolder: pinnedFolders.remove,
				renameTabLater,
				tabChanged: (owner) => tabPersistence.changed(owner),
				openTab,
				closeAsking,
				archive: sleepAndArchive.archive,
				splitWithTab: (id, side) => splitView.withTab(id, side),
				separateSplit: (owner, id) => splitView.separate(owner, id),
				swapPanes: (a, b) => splitView.swap(a, b),
				clearSiteData,
				savePermissions: (next) => sitePermissions.save(next),
				zoomSite,
				stopWatchingRedirects: (contents) => linkRouting.stopWatchingPage(contents),
				toggleSidebar: () => sidebar.toggle(),
			})

			const runPageAction = (
				contents: Page,
				id: PageAction,
				closePage: () => void,
				owner = current(),
			) => {
				if (contents.isDestroyed()) return
				Match.value(id).pipe(
					Match.when("CloseTab", closePage),
					Match.when("CopyUrl", () => desktop.writeText(contents.url())),
					Match.when("CopyMarkdownUrl", () =>
						desktop.writeText(markdownLink(contents.title(), contents.url())),
					),
					Match.when("Reload", () => contents.reload()),
					Match.when("ReloadWithoutCache", () => contents.reloadIgnoringCache()),
					Match.when("ClearCacheAndReload", () => clearCache(owner, contents)),
					Match.when("GoBack", () => {
						if (contents.canGoBack()) contents.goBack()
					}),
					Match.when("GoForward", () => {
						if (contents.canGoForward()) contents.goForward()
					}),
					Match.when("ZoomIn", () => zoomSite("In", contents)),
					Match.when("ZoomOut", () => zoomSite("Out", contents)),
					Match.when("ActualSize", () => zoomSite("Reset", contents)),
					Match.when("Print", () => contents.print()),
					Match.when("OpenDevTools", () => contents.openDevTools()),
					Match.exhaustive,
				)
			}

			const runFootAction = (id: "EditTheme" | "ImportArcThemes" | "ShowDownloads") => {
				const closing = Match.value({ id, overlay: overlays.current() }).pipe(
					Match.when({ id: "EditTheme", overlay: { _tag: "ThemeEditor" } }, () => true),
					Match.when(
						{ id: "ShowDownloads", overlay: { _tag: "Downloads", expanded: true } },
						() => true,
					),
					Match.orElse(() => false),
				)
				if (closing) return overlays.close()
				if (!prefs().sidebarVisible) sidebar.toggle()
				Match.value(id).pipe(
					Match.when("EditTheme", () => overlays.open(Overlay.cases.ThemeEditor.make({}))),
					Match.when("ImportArcThemes", () => void runFork(themeStore.importArc)),
					Match.when("ShowDownloads", () => downloadBucket.open(null, true)),
					Match.exhaustive,
				)
			}

			const addressOf = (tab: Page | undefined) => {
				if (tab === undefined) return ""
				const id = tabIdOf(tab)
				const open = id === undefined ? undefined : tabs.get(id)
				return open === undefined ? tab.url() : urlOf(open)
			}

			const actions = {
				NewTab: () => openPalette("NewTab"),
				OpenLocation: () => openPalette("CurrentTab"),
				CloseTab: (_, reopenable) => {
					const activeId = current().activeTabId
					if (activeId !== null) closeAsking(activeId, reopenable)
				},
				ReopenClosedTab: reopenClosedTab,
				OpenInTab: () => peekCard.openPeekInTab(),
				OpenLittleArcIn: () => undefined,
				OpenInOtherEngine: () => {
					const page = trialPage()
					if (page) openInOtherEngine(page)
				},
				ToggleSiteEngine: toggleSiteEngine,
				DuplicateTab: (tab) => {
					const url = addressOf(tab)
					if (url !== "") openTab(current(), url, true, "Today")
				},
				CopyUrl: (tab) => {
					const url = addressOf(tab)
					if (url === "") return
					desktop.writeText(url)
					toasts.show("CopiedUrl")
				},
				CopyMarkdownUrl: (tab) => {
					const url = addressOf(tab)
					if (tab === undefined || url === "") return
					const id = tabIdOf(tab)
					const open = id === undefined ? undefined : tabs.get(id)
					desktop.writeText(markdownLink(open === undefined ? tab.title() : titleOf(open), url))
					toasts.show("CopiedMarkdownUrl")
				},
				Reload: (tab) => tab?.reload(),
				ReloadWithoutCache: (tab) => tab?.reloadIgnoringCache(),
				ClearCache: () => clearCache(current(), undefined),
				ClearCacheAndReload: (tab) => {
					const shown = shownTab()
					const page = tab ?? (shown === undefined ? undefined : wake(shown).page)
					if (page !== undefined) clearCache(current(), page)
				},
				GoBack: (tab, reopenable) => {
					const id = tab === undefined ? undefined : tabIdOf(tab)
					const open = id === undefined ? undefined : tabs.get(id)
					if (open !== undefined) goBackIn(open, reopenable)
					else tab?.goBack()
				},
				GoForward: (tab) => tab?.goForward(),
				NextTab: () => cycle(1),
				PreviousTab: () => cycle(-1),
				RecentTab: () => switcher.step(1),
				RecentTabBackward: () => switcher.step(-1),
				NewLittleArc: () => openPalette("LittleArc"),
				PasteAndGo: () =>
					void runFork(
						desktop.readText.pipe(
							Effect.map((text) => pasteLine(Option.getOrUndefined(text))),
							Effect.andThen((line) =>
								Effect.sync(() => line !== null && linkRouting.openInput(line)),
							),
						),
					),
				TogglePin: () => toggleActiveZone("Pinned"),
				ToggleFavorite: () => toggleActiveZone("Favorite"),
				ClearToday: (_, reopenable) => {
					const cur = current()
					sleepAndArchive.archive(
						cur,
						clearedToday(cur.order, cur.splits, cur.activeTabId).map((placed) => placed.id),
						"Cleared",
						reopenable,
					)
				},
				ShowHistory: () => {
					if (!current().private) overlays.toggle(Overlay.cases.History.make({}))
				},
				ShowArchive: () => overlays.toggle(Overlay.cases.Archive.make({})),
				NewProfile: lifecycle.newProfile,
				NextProfile: () => stepProfile(1),
				PreviousProfile: () => stepProfile(-1),
				ToggleSidebar: sidebar.toggle,
				SwitchAddressBar: sidebar.switchAddressBar,
				ResetSidebarWidth: () => {
					sidebar.resize(SIDEBAR_WIDTH)
					saveLayout()
				},
				EditTheme: () => runFootAction("EditTheme"),
				ImportArcThemes: () => runFootAction("ImportArcThemes"),
				ShowDownloads: () => runFootAction("ShowDownloads"),
				ToggleFullScreen: () => window.setFullScreen(!window.isFullScreen()),
				PauseAllMedia: mediaControls.pauseAll,
				PictureInPicture: (tab) => {
					if (!engine.capabilities.pictureInPicture) return
					const id = current().activeTabId
					if (tab === undefined || id === null) return
					floatingVideos.forget(id)
					void runFork(togglePictureInPicture(tab))
				},
				OpenDevTools: (tab) => tab?.openDevTools(),
				OpenUiDevTools: () => ui.page.openDevTools(true),
				ImportFromArc: importRuns.openArcImport,
				ImportBookmarks: importRuns.openChromiumImport,
				ToggleAgentControl: toggleAgentControl,
				InstallCommandLineTool: installCommandLineTool,
				NewPullRequestsFolder: () => liveFolderSync.addLiveFolder(current(), "GitHubPullRequests"),
				NewFolder: pinnedFolders.createNew,
				PlayIntro: () => importRuns.playIntro(false),
				ShowOnboarding: () => importRuns.playIntro(true),
				FindInPage: find.open,
				FindNext: () => find.again(true),
				FindPrevious: () => find.again(false),
				MakeDefaultBrowser: makeDefaultBrowser,
				CheckForUpdates: () => {
					if (!prefs().sidebarVisible) sidebar.toggle()
					updater.check()
				},
				RestartToUpdate: () => afterAskingAboutDownloads(updater.restart),
				SplitView: () => openPalette("Split"),
				SeparateSplit: splitView.separateShown,
				FlipSplit: splitView.flip,
				ExpandSplitPane: splitView.expandPane,
				CloseSplitPane: splitView.closePane,
				ZoomIn: () => zoomShown("In"),
				ZoomOut: () => zoomShown("Out"),
				ActualSize: () => zoomShown("Reset"),
				ViewSource: (tab) => {
					if (tab !== undefined && originOf(tab.url()) !== null)
						openTab(current(), `view-source:${tab.url()}`, true, "Today")
				},
				Print: (tab) => tab?.print(),
				ShowShortcuts: () => overlays.toggle(Overlay.cases.Shortcuts.make({})),
				SendFeedback: () =>
					overlays.toggle(Overlay.cases.Feedback.make({ sending: false, failed: false })),
				NewPrivateProfile: lifecycle.newPrivateProfile,
				ClosePrivateProfile: () => void runFork(lifecycle.closePrivateProfile()),
				ShowSettings: () => overlays.toggle(Overlay.cases.Settings.make({ section: null })),
				ClearBrowsingData: () => overlays.open(Overlay.cases.Settings.make({ section: "Privacy" })),
				ManageExtensions: () => overlays.open(Overlay.cases.Settings.make({ section: "Extensions" })),
				ChangeAppIcon: () => overlays.open(Overlay.cases.Settings.make({ section: "Appearance" })),
				AddExtension: () => void openTab(current(), WEB_STORE_URL, true, "Today"),
				TakeScreenshot: () =>
					void runFork(
						captureSite.pipe(
							Effect.andThen((taken) =>
								taken ? Effect.sync(() => toasts.show("CopiedScreenshot")) : Effect.void,
							),
						),
					),
			} satisfies Record<ActionId, (tab: Page | undefined, reopenable: boolean) => void>

			const runAction = (id: ActionId, reopenable: boolean): void => {
				if (id !== "RecentTab" && id !== "RecentTabBackward") switcher.end(true)
				if (!actionAvailable(id, state())) return
				Match.value(id).pipe(
					Match.whenOr("NewTab", "OpenLocation", "SplitView", "NewLittleArc", constVoid),
					Match.orElse(() => overlays.closeIfShowing("Palette")),
				)
				Match.value(id).pipe(
					Match.whenOr(
						"GoBack",
						"GoForward",
						"Reload",
						"ReloadWithoutCache",
						"ClearCacheAndReload",
						() => linkRouting.stopWatchingPage(active()),
					),
					Match.orElse(constVoid),
				)
				actions[id](active(), reopenable)
			}

			const runUserAction = (id: ActionId, from: ActionSource, reopenable: boolean): void => {
				if (!actionSupported(id, { unsupported })) return
				if (!current().private) telemetry.record(actionUsage(id, from))
				const panel = [...modWindows.values()].find(
					(each) => each.window === windowHost.focusedWindow(),
				)
				if (panel) {
					if (id === "CloseTab") return panel.window.close()
					if (isPageAction(id)) return
					window.activate()
				}
				const little = littleArcWindows.focusedLittleArc()
				if (little !== undefined) {
					if (id === "OpenInTab") return littleArcWindows.openLittleArcInWindow(little.id)
					if (id === "OpenLittleArcIn")
						return littleArcWindows.showLittleMove(little.id, little.move === null)
					if (id === "CopyUrl") return littleArcWindows.copyLittleArcUrl(little, "CopiedUrl")
					if (id === "CopyMarkdownUrl")
						return littleArcWindows.copyLittleArcUrl(little, "CopiedMarkdownUrl")
					if (isPageAction(id))
						return runPageAction(little.view.page, id, () => little.window.close(), little.owner)
					window.show()
					window.focus()
				} else if (Overlay.guards.Peek(overlays.current()) && isPageAction(id)) {
					const peek = peekCard.current()
					if (peek !== null) return runPageAction(peek.view.page, id, overlays.close, peek.owner)
				}
				runAction(id, reopenable)
			}

			const run = (command: ShellCommand) =>
				ShellCommand.match(command, {
					QueryVisits: showVisits,
					ForgetVisit: showVisits,
					...downloadBucket.commands,
					...linkRouting.commands,
					// A page opened from the History sheet takes its place.
					OpenTab: (openCommand) => {
						overlays.closeIfShowing("History")
						linkRouting.commands.OpenTab(openCommand)
					},
					OpenLittleArc: ({ input }) => {
						overlays.closeIfShowing("Palette")
						if (!openedSettingsPage(input)) littleArcWindows.openLittleArc(resolve(input))
					},
					...shortcuts.commands,
					PointTabSwitcher: ({ index }) => switcher.point(index),
					EndTabSwitcher: ({ go }) => switcher.end(go),
					SelectTab: ({ id, pressed }) => selectTab(id, pressed === true),
					MoveSharedFavorite: ({ id, index, picks }) => moveSharedFavorite(id, index, picks),
					OpenSharedFavorite: ({ id }) => openSharedFavorite(id),
					CloseTab: ({ id }) => closeAsking(id, true),
					GoToPinnedPage: ({ id }) => goToPinnedPage(id),
					ReloadTab: ({ id }) => {
						const open = tabs.get(id)
						const contents = open === undefined ? undefined : live(open)
						linkRouting.stopWatchingPage(contents)
						contents?.reload()
					},
					NavigateTab: ({ id, input }) => {
						const open = tabs.get(id)
						if (open === undefined || openedSettingsPage(input)) return
						linkRouting.stopWatching(open)
						const url = resolve(input)
						if (open.profile === current() && routeToChromium(url)) return
						const destination = tabEngines.forAddress(open.profile, url)
						if (routes && open.engine !== destination) return switchPage(open, url, destination)
						if (open.view === null) {
							open.url = url
							tabPersistence.changed(open.profile)
							open.history = null
							wake(open).page.focus()
						} else {
							open.homing = open.pin !== null && samePage(url, open.pin.url)
							open.view.page.load(url)
							open.view.page.focus()
						}
					},
					MoveTab: ({ id, zone, index, picks }) => move(id, zone, index, picks),
					RunAction: ({ id }) => runUserAction(id, "Ui", true),
					...pinnedFolders.commands,
					ShowFolderMenu: ({ id, x, y }) => tabMenus.folder(id, x, y),
					RenameTab: ({ id, name }) => renameTab(id, name),
					EditTabName: ({ id }) => renameTabLater(id),
					OpenPalette: ({ mode }) => openPalette(mode),
					OpenSiteControls: ({ anchor }) => openSiteControls(anchor),
					FindInPage: ({ text, forward }) => find.search(text, forward),
					CloseOverlay: overlays.close,
					FinishedOverlayExit: overlays.finishExit,
					StartedIntro: startedIntro,
					ShareSite: ({ x, y }) => shareSite(x, y),
					CaptureSite: () => void runFork(captureSite),
					SubmitFeedback: feedbackSheet.submit,
					...sitePermissions.commands,
					AnswerEnginePrompt: ({ id, answer }) => engineAsks.answer(id, answer),
					AnswerSignIn: ({ id, credentials }) => {
						signIns.answer(id, credentials)
						syncPrompt()
					},
					ToggleSiteMuted: toggleSiteMuted,
					...siteDarkMode.commands,
					...mediaControls.commands,
					ZoomSite: ({ direction }) => zoomSite(direction),
					CreateBoost: boostPages.createBoost,
					ChangeBoost: ({ id, change }) => boostPages.changeBoost(id, change, current()),
					DeleteBoost: ({ id }) => boostPages.deleteBoost(id, current()),
					ZapElements: () => void runFork(boostPages.zapElements),
					ActivateExtension: (action) => {
						const cur = current()
						if (action.profile !== cur.id || !cur.session.extensions.has(action.id)) return
						overlays.closeIfShowing("SiteControls")
						void runFork(
							activateExtension(action).pipe(
								Effect.catch((error) =>
									Effect.logWarning("Extension activation failed", error).pipe(
										Effect.andThen(
											notify(
												"The extension did not open",
												typeof error.cause === "string"
													? error.cause
													: "Its button did nothing.",
											),
										),
									),
								),
							),
						)
					},
					ToggleExtensionPinned: ({ id }) => toggleExtensionPinned(id),
					InstallExtension: ({ id }) => installExtensionFromSettings(id),
					UninstallExtension: ({ id }) => current().session.extensions.uninstall(id),
					BeginSidebarResize: sidebar.beginResize,
					ResizeSidebar: ({ width }) => sidebar.resize(width),
					EndSidebarResize: sidebar.endResize,
					ShowFloatingSidebar: () => {
						sidebar.finish()
						floatingSidebar.show()
					},
					HideFloatingSidebar: floatingSidebar.hide,
					HideSidebarByDrag: ({ width }) => sidebar.hideByDrag(width),
					SelectProfile: ({ id }) => {
						const next = profileOf(id)
						if (next !== undefined) selectProfile(next)
					},
					MoveTabsToProfile: ({ ids, profile: to }) => {
						const target = profileOf(to)
						if (target !== undefined)
							moveAcross(ids, target, ([moved]) => moved !== undefined && select(moved))
					},
					ShowProfileMenu: ({ id, x, y }) => lifecycle.menu(id, x, y),
					SetProfileIcon: ({ id, icon }) => lifecycle.setIcon(id, icon),
					RenameProfile: ({ id, name }) => lifecycle.rename(id, name),
					EditProfile: ({ id, x, y }) => lifecycle.edit(id, x, y),
					TogglePinnedCollapsed: ({ id }) => {
						const owner = profileOf(id)
						if (owner === undefined || owner.private || owner.pinnedTree.length === 0) return
						owner.pinnedCollapsed = !owner.pinnedCollapsed
						saveProfiles()
						publish()
					},
					ShowNewMenu: ({ anchor }) => overlays.toggle(Overlay.cases.NewMenu.make({ anchor })),
					ShowTabMenu: ({ id, x, y, picks }) =>
						picks !== undefined && picks.length > 1 && picks.includes(id)
							? tabMenus.pickedTabs(id, picks, x, y)
							: tabMenus.tab(id, x, y),
					ShowSiteMenu: ({ x, y }) => tabMenus.site(x, y),
					ShowNavigationMenu: ({ x, y }) => tabMenus.navigation(x, y),
					SelectTheme: ({ id }) => themeStore.change(selectTheme(themeStore.current(), id)),
					EditTheme: ({ backdrop }) =>
						themeStore.change(editActiveTheme(themeStore.current(), backdrop, newThemeId())),
					PlayHaptic: ({ pattern }) => haptics.play(pattern),
					SetThemeMode: ({ mode }) =>
						themeStore.change(
							setActiveThemeMode(themeStore.current(), appearance(), mode, newThemeId()),
						),
					DeleteTheme: ({ id }) => {
						for (const each of profiles) if (each.themeId === id) each.themeId = DEFAULT_THEME_ID
						saveProfiles()
						themeStore.change(deleteTheme(themeStore.current(), id))
					},
					OpenArcImport: importRuns.openArcImport,
					ImportFromArc: ({ selection }) => importRuns.importFromArc(selection),
					OpenChromiumImport: importRuns.openChromiumImport,
					ImportFromChromium: ({ selection }) => importRuns.importFromChromium(selection),
					OpenFolderPreview: ({ id, anchor }) => openFolderPreview(id, anchor),
					TakeOverlayKeyboard: takeOverlayKeyboard,
					StopAgents: stopAgents,
					DismissUpdatedCard: () => {
						changeLayout({ updatedCard: null })
					},
					OpenUpdatedCardRow: ({ row }) => {
						const card = prefs().updatedCard
						if (card === null) return
						linkRouting.openInput(updatedCardUrl(row, card))
						if (row === "Star") changeLayout({ starAsked: true })
					},
					ToggleGroupCollapsed: ({ id }) => groups.toggleCollapsed(id),
					CloseGroup: ({ id }) => groups.closeGroup(id, true),
					SaveMod: ({ profile: id, manifest }) => {
						const cur = current()
						if (cur.id === id && !cur.private) cur.mods.save(manifest)
					},
					OpenModCommand: ({ profile: owner, id, command, detach }) => {
						const target = profileOf(owner)
						const entry = modCommand(target?.mods.find(id), command)
						if (!target || target.private || !entry) return
						const cur = current()
						if (detach) {
							const shown = overlays.current()
							if (
								target === cur &&
								Overlay.guards.Palette(shown) &&
								shown.mod?.id === id &&
								shown.mod.command === command
							)
								overlays.close()
							popOutMod(target, id, command, entry.height)
						} else if (target === cur) {
							const shown = overlays.current()
							const mode = Overlay.guards.Palette(shown) ? shown.mode : "NewTab"
							if (mode !== "Split")
								overlays.open(Overlay.cases.Palette.make({ mode, mod: { id, command } }))
						}
					},
					BackModCommand: () => {
						const shown = overlays.current()
						if (Overlay.guards.Palette(shown) && shown.mod)
							overlays.open(Overlay.cases.Palette.make({ mode: shown.mode }))
					},
					SetModState: ({ profile: owner, id, instance, value }) =>
						profileOf(owner)?.mods.share(id, instance, value),
					SetModSurface: ({ profile: owner, id, surface, visible }) => {
						const cur = current()
						if (cur.id === owner && !cur.private) cur.mods.show(id, surface, visible)
					},
					SetModEnabled: ({ profile: owner, id, enabled }) => {
						const cur = current()
						if (cur.id === owner && !cur.private) cur.mods.enable(id, enabled)
					},
					RemoveMod: ({ profile: owner, id }) => {
						const cur = current()
						if (cur.id === owner && !cur.private) cur.mods.remove(id)
					},
					UseModProvider: (request) => {
						const cur = current()
						const target = providerTarget(
							request,
							cur.id,
							cur.private,
							cur.mods.find(request.id),
							cur.session.extensions,
						)
						if (!target) return
						if (request.action === "Install") return installExtensionFromSettings(target.id)
						if (overlays.current() !== null) overlays.close()
						for (const tab of tabs.values()) {
							if (tab.profile === cur && urlOf(tab).split("?")[0] === target.setupPage)
								return select(tab.id)
						}
						if (!active()) openTab(cur, target.helpUrl, true, "Today")
						void runFork(
							clickExtensionButton({ window, activateExtension }, target.id).pipe(
								Effect.catch(() =>
									notify(
										"Could not open the extension",
										"Try opening it from the Extensions menu.",
									),
								),
							),
						)
					},
					RefreshMod: ({ profile: owner, id }) => {
						const cur = current()
						if (cur.id === owner && !cur.private) cur.mods.refresh(id)
					},
					OpenModLink: ({ profile: owner, id, url }) => {
						const cur = current()
						const mod = cur.mods.find(id)
						if (cur.id === owner && mod?.enabled && mod.rows.some((row) => row.url === url))
							openTab(cur, url, true, "Today")
					},
					ToggleLiveFolderCollapsed: ({ id }) =>
						liveFolderSync.changeLiveFolder(id, (folder) => ({
							...folder,
							collapsed: !folder.collapsed,
						})),
					OpenLiveFolderItem: ({ id, url }) => liveFolderSync.openLiveFolderItem(id, url),
					ConnectLiveFolder: () => void runFork(liveFolderSync.connectLiveFolders),
					ShowLiveFolderMenu: ({ id, x, y }) => liveFolderSync.liveFolderMenu(id, x, y),
					ChooseMenuItem: ({ menu: id, item }) => menus.choose(id, item),
					DismissMenu: ({ menu: id }) => menus.dismiss(id),
					...sleepAndArchive.commands,
					OpenPeekInTab: ({ inSourceTab }) => peekCard.openPeekInTab(inSourceTab === true),
					CloseSidePanel: closeShownSidePanel,
					NavigateLittleArc: ({ id, navigation }) =>
						littleArcWindows.navigateLittleArc(id, navigation),
					CopyLittleArcUrl: ({ id }) => {
						const little = littleArcs.get(id)
						if (little !== undefined) littleArcWindows.copyLittleArcUrl(little, "CopiedUrl")
					},
					OpenLittleArcInWindow: ({ id }) => littleArcWindows.openLittleArcInWindow(id),
					ShowLittleArcMove: ({ id, shown }) => littleArcWindows.showLittleMove(id, shown),
					SearchLittleArcMove: ({ id, search }) => littleArcWindows.searchLittleMove(id, search),
					MoveLittleArc: ({ id, profile: target }) => littleArcWindows.moveLittleArc(id, target),
					BeganTabDrag: ({ id }) => beginTabDrag(id),
					EndedTabDrag: () => {
						forgetDrag()
						splitView.endDrag()
					},
					...splitView.commands,
					ShowAppMenu: ({ menu: shown, x, y }) => desktop.popupAppMenu(shown, window, x, y),
					PressWindowButton: ({ button }) =>
						Match.value(button).pipe(
							Match.when("Close", () => window.close()),
							Match.when("Minimize", () => {
								if (!window.isFullScreen()) window.minimize()
							}),
							Match.when("Zoom", () =>
								window.isFullScreen()
									? window.setFullScreen(false)
									: window.toggleMaximized(),
							),
							Match.exhaustive,
						),
					SetUsageSharing: ({ enabled }) => {
						telemetry.setEnabled(enabled)
						publish()
					},
					SetContentBlocking: ({ enabled }) => void runFork(blocking.setEnabled(enabled)),
					SetBlockingList: ({ id, enabled }) => void runFork(blocking.setList(id, enabled)),
					UpdateBlockingLists: () => void runFork(blocking.update),
					ToggleSiteBlocking: toggleSiteBlocking,
					ShowPrivacyPolicy: () => littleArcWindows.openLittleArc(PRIVACY_URL),
					SetAddressBar: ({ place }) => sidebar.setAddressBar(place),
					SetWindowOpacity: ({ opacity }) => {
						if (changeLayout({ windowOpacity: clampWindowOpacity(opacity) }))
							window.setTranslucent(prefs().windowOpacity < 1)
					},
					SetConfirmQuit: ({ confirm }) => void changeLayout({ confirmQuit: confirm }),
					SetShareFavorites: ({ enabled }) => {
						if (enabled === prefs().shareFavorites) return
						if (enabled)
							changeLayout({
								shareFavorites: true,
								favoriteOrder: sharedGrid(current()).map(favoriteKeyOf),
							})
						else {
							changeLayout({ shareFavorites: false })
							stopSharing()
						}
					},
					SetMemorySaver: ({ mode }) => {
						if (changeLayout({ memorySaver: mode })) sleepAndArchive.manage()
					},
					SetBetaUpdates: ({ enabled }) => {
						if (updateBusy(updater.state().status) || !changeLayout({ betaUpdates: enabled }))
							return
						updater.setBetaUpdates(enabled)
						if (desktop.isPackaged) updater.check()
					},
					SetWindowButtonsShown: ({ shown }) => void changeLayout({ windowButtonsShown: shown }),
					SetSearchEngine: ({ engine: nextEngine }) => {
						const kept = keptSearchEngine(nextEngine)
						if (kept !== undefined) void changeLayout({ searchEngine: kept })
					},
					AddSiteSearch: ({ search }) => {
						const siteSearches = addedSiteSearch(prefs().siteSearches, search)
						if (siteSearches !== null) void changeLayout({ siteSearches })
					},
					SetSearchSuggestions: ({ mode }) => void changeLayout({ searchSuggestions: mode }),
					SuggestSearches: ({ text }) => searchSuggestions.suggest(text),
					RemoveSiteSearch: ({ keyword }) =>
						void changeLayout({ siteSearches: removedSiteSearch(prefs().siteSearches, keyword) }),
					SetAppIcon: ({ icon }) => {
						if (unsupported.includes("AppIcon")) return
						if (changeLayout({ appIcon: icon })) showAppIcon()
					},
					ClearBrowsingData: ({ data }) => clearBrowsingData(current(), data),
					RefreshWebsiteStorage: () => {
						if (overlays.current()?._tag === "Settings")
							runFork(current().session.websiteStorage.refresh)
					},
					DeleteHistoryEntry: ({ url }) => deleteHistoryEntry(url),
					RememberPalettePick: ({ typed, pick }) => {
						const cur = current()
						changePalette(
							cur,
							PalettePick.match(pick, {
								Page: ({ url }) => learnPick(cur.palette, typed, url),
								Action: ({ id }) => noteActionUse(cur.palette, id),
							}),
						)
					},
				})

			// Register CommandDispatcher hooks into lower tiers.
			chrome.registerHooks({
				recording: shortcuts.stopRecording,
			})

			profileRegistry.registerHooks({
				editTheme: () => {
					if (!Overlay.guards.ThemeEditor(overlays.current())) runFootAction("EditTheme")
				},
			})

			tabStore.registerHooks({
				shortcutPressing: shortcuts.pressing,
				shortcutMainKeys: shortcuts.mainKeys,
				shortcutCurrent: shortcuts.current,
			})

			secondaryWindows.registerHooks({
				shortcutsFor: shortcuts.shortcutsFor,
			})

			stateProjection.registerHooks({
				keyBindings: shortcuts.current,
				recordingShortcut: shortcuts.recording,
				bindSplitKeys: shortcuts.bindSplitKeys,
			})

			return {
				shortcuts,
				guardDownloads,
				guardPages,
				requestQuit,
				run,
				runUserAction,
				runAction,
			}
		}),
	},
) {
	static readonly layer = Layer.effect(this, this.make)
}
