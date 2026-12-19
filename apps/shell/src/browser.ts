/** Browser composition, startup and the public API for the host and control server. */
import { forEachEvent, PageEvent, type PageMessage, UiHost, WindowEvent, WindowHost } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import {
	type ActionId,
	type AgentState,
	type Boost,
	type BoostId,
	Channel,
	FrameMedia,
	type GroupId,
	MediaReport,
	Overlay,
	type ProfileId,
	ShellCommand,
	type TabId,
	type TabZone,
	type ToastKind,
	WidevineFailure,
} from "@bark/protocol"
import { Context, Effect, Layer, Option, Predicate, Schedule, Schema, Stream } from "effect"
import { ContentBlocking } from "./blocking/content-blocking.ts"
import { live } from "./browser-model.ts"
import { AgentControl } from "./browser/AgentControl.ts"
import { BrowserHistory } from "./browser/BrowserHistory.ts"
import { BrowserImports } from "./browser/BrowserImports.ts"
import { BrowserPrefs } from "./browser/BrowserPrefs.ts"
import { BrowserRuntime } from "./browser/BrowserRuntime.ts"
import { CommandDispatcher } from "./browser/CommandDispatcher.ts"
import { ExtensionsAndMods } from "./browser/ExtensionsAndMods.ts"
import { PageLifecycle } from "./browser/PageLifecycle.ts"
import { ProfileRegistry } from "./browser/ProfileRegistry.ts"
import { SecondaryWindows } from "./browser/SecondaryWindows.ts"
import { SiteControls } from "./browser/SiteControls.ts"
import { StateProjection } from "./browser/StateProjection.ts"
import { TabMaintenance } from "./browser/TabMaintenance.ts"
import { TabStore } from "./browser/TabStore.ts"
import { WindowChrome } from "./browser/WindowChrome.ts"
import { ElectronSignIns } from "./electron-sign-ins.ts"
import { IncomingLinks } from "./links.ts"
import { LIVE_FOLDER_REFRESH } from "./live-folders.ts"
import { exitPageFullScreen } from "./media.ts"
import { savedProfilesOf } from "./private.ts"
import { encodeSavedProfiles, readableProfiles } from "./profiles.ts"
import { savedLayout, savedThemes } from "./saved.ts"
import { Storage } from "./storage.ts"
import { Telemetry } from "./telemetry.ts"
import { Updater } from "./updater.ts"
import { type ActionSource, commandUsage, launchUsage, processGoneUsage } from "./usage.ts"

export const StartUrl = Context.Reference<string>("bark/StartUrl", {
	defaultValue: () => "https://www.google.com",
})

const OVERLAY_QUERY = { view: "overlay" }
const APPEARANCE_WAIT_MS = 2_000
const EDGE_CHECK_MS = 1_000
const INTRO_START_DEADLINE_MS = 2_000

const decodeCommand = Schema.decodeUnknownOption(ShellCommand)
const modCommandFromUi = ShellCommand.isAnyOf(["SetModState", "OpenModCommand"])
const keepsPaletteOpen = ShellCommand.isAnyOf([
	"FinishedOverlayExit",
	"OpenModCommand",
	"BackModCommand",
	"SetModState",
	"RememberPalettePick",
	"DeleteHistoryEntry",
	"SetSearchSuggestions",
	"SuggestSearches",
])
const decodeMediaReport = Schema.decodeUnknownOption(MediaReport)
const decodeWidevineFailure = Schema.decodeUnknownOption(WidevineFailure)
const decodeFrameMedia = Schema.decodeUnknownOption(FrameMedia)

/** Install scoped listeners before the UI loads. Only trusted UI documents can send commands. */
const listenToPages = Effect.fn("Browser.listenToPages")(function* () {
	const { clock, tearingDown, publish } = yield* BrowserRuntime
	const uiHost = yield* UiHost
	const { window, ui, overlayView, overlays } = yield* WindowChrome
	const { current } = yield* ProfileRegistry
	const { tabs, tabIdOf, splitView, isShown, select } = yield* TabStore
	const { engineAsks } = yield* PageLifecycle
	const { floatingVideos, littleArcs, modWindows, pagePlaying, handleLinkMessage } = yield* SecondaryWindows
	const { resetPage } = yield* StateProjection
	const { run } = yield* CommandDispatcher
	const telemetry = yield* Telemetry
	const fromUi = ({ page: sender, fromUiDocument }: PageMessage) =>
		fromUiDocument &&
		(sender === ui.page ||
			sender === overlayView.page ||
			modWindows.has(sender) ||
			[...littleArcs.values()].some((little) => little.toolbar.page === sender))

	const onMessages = (channel: string, handle: (message: PageMessage) => void) =>
		forEachEvent(uiHost.messages(channel), (message) => Effect.sync(() => handle(message)), channel).pipe(
			Effect.forkScoped,
		)

	yield* onMessages(Channel.ready, (message) => {
		if (!fromUi(message)) return
		resetPage(message.page)
		publish()
	})

	// BOUNDARY: what the UI sent, decoded before use.
	yield* onMessages(Channel.command, (message) => {
		const { page, payload } = message
		if (!fromUi(message)) return
		const command = decodeCommand(payload)
		if (Option.isNone(command)) return
		const { value } = command
		if ((value._tag === "QueryVisits" || value._tag === "ForgetVisit") && page !== overlayView.page)
			return
		const panel = modWindows.get(page)
		if (panel && (!Predicate.isTagged(value, "SetModState") || value.id !== panel.id)) return
		const cur = current()
		if (modCommandFromUi(value)) {
			const owner =
				panel?.owner ??
				[...littleArcs.values()].find((little) => little.toolbar.page === page)?.owner ??
				cur
			if (owner.private || owner.id !== value.profile) return
		}
		if (page === overlayView.page && !keepsPaletteOpen(value))
			overlays.closeIfShowing("Palette", "NewMenu")
		if (!cur.private) Option.map(commandUsage(value), telemetry.record)
		run(value)
	})

	// BOUNDARY: a page's own report of its media, from its main frame (`media-page.ts`).
	yield* onMessages(Channel.media, ({ page, fromMainFrame, payload }) => {
		const id = tabIdOf(page)
		const open = id === undefined ? undefined : tabs.get(id)
		if (!fromMainFrame) return
		const report = decodeMediaReport(payload)
		if (Option.isNone(report)) return
		if (open === undefined) return void pagePlaying.set(page, report.value.playing)
		const floatedBefore = floatingVideos.floatingNow(open)
		open.media = report.value
		open.mediaAt = clock.currentTimeMillisUnsafe()
		engineAsks.mediaReported(open, report.value)
		floatingVideos.keepOne(open, floatedBefore)
		publish()
	})

	// BOUNDARY: a Chromium page's word that its Widevine failed (`widevine-page.ts`).
	yield* onMessages(Channel.widevine, ({ page, payload }) => {
		const id = tabIdOf(page)
		const open = id === undefined ? undefined : tabs.get(id)
		if (open === undefined || open.contents !== page || tearingDown()) return
		const failure = decodeWidevineFailure(payload)
		if (Option.isSome(failure)) engineAsks.widevineFailed(open, failure.value.origin)
	})

	// BOUNDARY: a frame inside a tab's page says whether it plays media (`media-page.ts`).
	yield* onMessages(Channel.frameMedia, ({ page, payload }) => {
		const id = tabIdOf(page)
		const open = id === undefined ? undefined : tabs.get(id)
		if (open === undefined) return
		const report = decodeFrameMedia(payload)
		if (Option.isNone(report)) return
		const floatedBefore = floatingVideos.floatingNow(open)
		const said = report.value
		if (!said.lasting && !said.pictureInPicture) open.frameMedia.delete(said.frame)
		else {
			open.frameMedia.delete(said.frame)
			open.frameMedia.set(said.frame, said)
			for (const oldest of open.frameMedia.keys()) {
				if (open.frameMedia.size <= 16) break
				open.frameMedia.delete(oldest)
			}
		}
		floatingVideos.keepOne(open, floatedBefore)
		publish()
	})

	// BOUNDARY: link hover, gesture and modified-click reports from injected page scripts.
	yield* onMessages(Channel.link, ({ page, payload }) => handleLinkMessage(page, payload))
	yield* onMessages(Channel.splitLink, splitView.receiveLink)
	yield* onMessages(Channel.backToTab, ({ page }) => {
		const id = tabIdOf(page)
		if (id === undefined || !tabs.has(id) || tearingDown()) return
		floatingVideos.forget(id)
		if (current().activeTabId !== id || !isShown(id)) select(id)
		window.activate()
	})

	return onMessages
})

/** A failed restore must still reach sync as incomplete, so it cannot overwrite a good sidebar. */
const restoreAndStartSync = Effect.fn("Browser.restoreAndStartSync")(function* () {
	const { engine, userData, runFork, tearingDown, publish } = yield* BrowserRuntime
	const {
		files: { layout: layoutFile, themes: themesFile, profiles: profilesFile },
		initialText: { layout: layoutText, themes: themesText, profiles: profilesText },
		prefs,
		changeLayout,
	} = yield* BrowserPrefs
	const { overlays, overlayView } = yield* WindowChrome
	const profileRegistry = yield* ProfileRegistry
	const { profiles, current, profileOf, themeStore, startProfile, lifecycle, browserSync } = profileRegistry
	const { tabs, sidebar, tabPersistence, sharedGrid, select, releaseShared, stopSharing, addTab } =
		yield* TabStore
	const storage = yield* Storage
	const electronSignIns = yield* ElectronSignIns
	const incomplete = new Set<ProfileId>()
	for (const each of profiles) {
		if (!(yield* tabPersistence.restore(each))) incomplete.add(each.id)
		if (each === current() && each.activeTabId !== null) select(each.activeTabId)
		else publish()
	}
	tabPersistence.finishRestoring()
	profileRegistry.markRestored()
	if (prefs().shareFavorites) {
		const originals = new Set(sharedGrid().map((open) => open.favoriteKey))
		for (const { shared } of tabs.values())
			if (shared && !originals.has(shared.from)) releaseShared(shared.from)
	} else stopSharing()

	yield* electronSignIns
		.migrate(
			userData,
			profiles
				.filter((each) => !each.private)
				.map((each) => ({ id: each.id, setCookie: each.session.setCookie })),
		)
		.pipe(
			Effect.tap((signedIn) =>
				Effect.sync(() => {
					for (const open of tabs.values())
						if (
							signedIn.includes(open.profile.id) &&
							open.engine === engine.name &&
							open.contents !== null &&
							/^https?:/.test(open.contents.url())
						)
							open.contents.reload()
				}),
			),
			Effect.forkScoped,
		)

	return yield* browserSync.start({
		root: userData,
		restored: {
			sidebarsMissing: incomplete,
			profiles: profilesText !== undefined && readableProfiles(profilesText) === "Whole",
			themes: themesText !== undefined && savedThemes.readable(themesText) === "Whole",
			layout: layoutText !== undefined && savedLayout.readable(layoutText) === "Whole",
		},
		tearingDown,
		model: () => ({ profiles, tabs, themes: themeStore.current().themes, prefs: prefs() }),
		profileOf,
		tabs,
		pin: (owner, url) => addTab(owner, "Pinned", { url }),
		addProfile: (meta) =>
			Effect.gen(function* () {
				const { owner, ready } = yield* startProfile(meta)
				runFork(ready.pipe(Effect.forkIn(owner.scope)))
			}).pipe(lifecycle.starts.withPermit),
		themes: themeStore,
		activeThemeId: () => current().themeId,
		setAddressBar: sidebar.setAddressBar,
		setConfirmQuit: (confirmQuit) => changeLayout({ confirmQuit }),
		persist: Effect.suspend(() => {
			const writes = [
				storage.save(
					profilesFile,
					encodeSavedProfiles(
						savedProfilesOf(profiles, current().id, profileRegistry.lastPublic()),
					),
				),
				storage.save(themesFile, savedThemes.write(themeStore.current())),
				storage.save(layoutFile, savedLayout.write(prefs())),
			]
			writes.push(tabPersistence.checkpoint)
			return Effect.all(writes).pipe(Effect.map((results) => results.every(Boolean)))
		}),
		settingsOpen: () => Overlay.guards.Settings(overlays.current()),
		overlayPage: () => overlayView.page,
		runFork,
		publish,
	})
})

const browserServices = CommandDispatcher.layer.pipe(
	Layer.provideMerge(StateProjection.layer),
	Layer.provideMerge(BrowserImports.layer),
	Layer.provideMerge(BrowserHistory.layer),
	Layer.provideMerge(ExtensionsAndMods.layer),
	Layer.provideMerge(SiteControls.layer),
	Layer.provideMerge(TabMaintenance.layer),
	Layer.provideMerge(SecondaryWindows.layer),
	Layer.provideMerge(PageLifecycle.layer),
	Layer.provideMerge(TabStore.layer),
	Layer.provideMerge(ProfileRegistry.layer),
	Layer.provideMerge(WindowChrome.layer),
	Layer.provideMerge(AgentControl.layer),
	Layer.provideMerge(BrowserPrefs.layer),
	Layer.provideMerge(BrowserRuntime.layer),
)

export class Browser extends Context.Service<Browser>()("bark/Browser", {
	make: Effect.gen(function* () {
		const agentControl = yield* AgentControl
		const runtime = yield* BrowserRuntime
		const browserPrefs = yield* BrowserPrefs
		const chrome = yield* WindowChrome
		const profileRegistry = yield* ProfileRegistry
		const tabStore = yield* TabStore
		const pageLifecycle = yield* PageLifecycle
		const secondaryWindows = yield* SecondaryWindows
		const sleepAndArchive = yield* TabMaintenance
		const siteControls = yield* SiteControls
		const extensionsAndMods = yield* ExtensionsAndMods
		const imports = yield* BrowserImports
		const stateProjection = yield* StateProjection
		const commandDispatcher = yield* CommandDispatcher

		// `scripts/check-engine.ts` enforces the strict import DAG; registered hooks handle explicit reverse runtime callbacks.
		chrome.verifyHooks()
		profileRegistry.verifyHooks()
		tabStore.verifyHooks()
		pageLifecycle.verifyHooks()
		secondaryWindows.verifyHooks()
		stateProjection.verifyHooks()

		const windowHost = yield* WindowHost
		const uiHost = yield* UiHost
		const desktop = yield* Desktop
		const incomingLinks = yield* IncomingLinks
		const updater = yield* Updater
		const telemetry = yield* Telemetry
		const blocking = yield* ContentBlocking

		const { engine, runFork, publish } = runtime
		const { introduces, prefs, buttonsVisible, showAppIcon } = browserPrefs
		const { window, ui, overlayView, toasts, overlays, introDeadline, showWindow } = chrome
		const { profiles, current, publicProfile, themeStore } = profileRegistry
		const {
			tabs,
			groups,
			tabPersistence,
			floatingSidebar,
			sidebar,
			switcher,
			shownTabs,
			contentsOf,
			layout,
			openTab,
			move,
			select,
			selectTabAt,
			selectProfileAt,
			close,
		} = tabStore
		const { sampleEdge, leavePageFullScreen } = pageLifecycle
		const { floatingVideos, extensionPopups, linkRouting, hasLinkHover } = secondaryWindows
		const { siteDarkMode, sitePermissions, zoomSite, setSiteMuted, downloadBucket, clearSiteData } =
			siteControls
		const { boostPages, liveFolderSync, activateExtension, setExtensionPinned } = extensionsAndMods
		const { arcImport, chromiumImport } = imports
		const { refreshDefaultBrowser } = chrome.integration
		const { state, agentState } = stateProjection
		const { shortcuts, guardDownloads, guardPages, requestQuit, run, runUserAction } = commandDispatcher

		const setAgent = (next: Pick<AgentState, "clients" | "driving">) => {
			const agent = agentControl.current()
			if (next.clients > agent.clients) telemetry.record({ name: "agent_connected", attributes: {} })
			const before = new Set(agent.driving)
			const after = new Set(next.driving.filter((id) => tabs.has(id)))
			agentControl.update(next.clients, [...after])
			for (const id of before) if (!after.has(id)) tabStore.keepRendering(id, false)
			for (const id of after) if (!before.has(id)) tabStore.keepRendering(id, true)
			if (before.size !== after.size || [...after].some((id) => !before.has(id))) layout()
			publish()
		}

		// Stop sidebar timers cleanly when the browser scope closes.
		yield* Effect.addFinalizer(() =>
			Effect.sync(() => {
				sidebar.stop()
				floatingSidebar.close()
			}),
		)

		showAppIcon()
		yield* Stream.runForEach(desktop.appearanceChanges, () =>
			Effect.sync(() => {
				if (prefs().appIcon === "Default") showAppIcon()
				siteDarkMode.darkenAll()
				publish()
			}),
		).pipe(Effect.forkScoped)
		yield* Stream.runForEach(blocking.changes, () => Effect.sync(publish)).pipe(Effect.forkScoped)
		const stopUpdates = updater.onChange(publish)
		yield* Effect.addFinalizer(() => Effect.sync(stopUpdates))

		const { started, first } = yield* profileRegistry.boot
		themeStore.show(first.themeId, false)
		for (const { ready } of started) yield* ready

		const onMessages = yield* listenToPages()

		window.setButtonsVisible(buttonsVisible())
		window.beforeClose(() => {
			tabPersistence.flush()
			for (const each of profiles) each.mods.flush()
			runtime.markClosing()
			sidebar.stop()
			floatingSidebar.close()
			overlays.stop()
		})

		const leftOnBlur = !desktop.reportsAppResignation
		window.onResize(() => {
			layout()
			floatingSidebar.resized()
			if (hasLinkHover()) overlays.fitIdle()
		})

		yield* forEachEvent(
			window.events,
			(event) =>
				Effect.sync(() =>
					WindowEvent.$match(event, {
						EnteredFullScreen: () => {
							publish()
							sidebar.squareChanged()
						},
						LeftFullScreen: () => {
							publish()
							sidebar.squareChanged()
							const currentFull = chrome.fullScreenTab()
							const page = currentFull === null ? undefined : tabs.get(currentFull)
							const contents = page === undefined ? undefined : live(page)
							chrome.setFullScreenForPage(false)
							if (contents !== undefined) void runFork(exitPageFullScreen(contents))
							if (page !== undefined) leavePageFullScreen(page.id)
						},
						Closed: desktop.quit,
						Blurred: () => {
							switcher.end(true)
							chrome.setWindowKey(false)
							publish()
							if (leftOnBlur)
								setImmediate(() => {
									if (!windowHost.hasFocus()) floatingVideos.floatShown()
								})
						},
						Minimized: floatingVideos.floatShown,
						Hidden: () => undefined,
						Focused: () => {
							chrome.setWindowKey(true)
							publish()
							floatingVideos.landShown()
							liveFolderSync.refreshLiveFoldersIfStale()
							refreshDefaultBrowser()
						},
						Maximized: () => undefined,
						ControlReleased: () => switcher.end(true),
						KeysRecorded: ({ keys }) => shortcuts.recorded(keys),
					}),
				),
			"The window's event",
		).pipe(Effect.forkScoped)

		if (!leftOnBlur)
			yield* Stream.runForEach(desktop.resigned, () =>
				Effect.sync(floatingVideos.lookAfterResigning),
			).pipe(Effect.forkScoped)

		layout()

		runFork(
			ui.page.events.pipe(
				Stream.filter(PageEvent.$is("FinishedLoad")),
				Stream.runHead,
				Effect.andThen(
					Effect.sync(() =>
						Overlay.guards.Intro(overlays.current())
							? introDeadline.restart(INTRO_START_DEADLINE_MS, Effect.sync(showWindow))
							: showWindow(),
					),
				),
			),
		)
		yield* ui.ready
		yield* overlayView.ready
		uiHost.loadUi(ui)
		uiHost.loadUi(
			overlayView,
			desktop.nativeToasts ? { ...OVERLAY_QUERY, nativeToasts: "1" } : OVERLAY_QUERY,
		)

		yield* Effect.timeoutOption(desktop.appearanceKnown, APPEARANCE_WAIT_MS)
		const syncRequests = yield* restoreAndStartSync()
		yield* onMessages(Channel.sync, syncRequests)

		yield* Effect.suspend(() => Effect.forEach(shownTabs(), sampleEdge, { discard: true })).pipe(
			Effect.schedule(Schedule.spaced(EDGE_CHECK_MS)),
			Effect.forkScoped,
		)
		yield* sleepAndArchive.start
		yield* liveFolderSync.fetchLiveFolders.pipe(
			Effect.repeat(Schedule.spaced(LIVE_FOLDER_REFRESH)),
			Effect.forkScoped,
		)

		desktop.guardQuit(guardDownloads)
		desktop.guardQuit(guardPages)
		window.guardClose(guardDownloads)
		window.guardClose(() => guardPages() === true)
		desktop.beforeQuit(() => {
			tabPersistence.flush()
			for (const each of profiles) each.mods.flush()
		})

		if (current().order.length === 0) openTab(current(), yield* StartUrl, true, "Today")
		if (introduces) {
			arcImport.rescan()
			chromiumImport.rescan()
		}
		incomingLinks.take(linkRouting.openIncomingLink)

		shortcuts.ready()
		telemetry.record(launchUsage(state()))
		yield* forEachEvent(
			engine.processesGone,
			(gone) =>
				Effect.logWarning(`A ${gone.process} process went: ${gone.reason}`).pipe(
					Effect.andThen(
						Effect.sync(() => telemetry.record(processGoneUsage(gone.process, gone.reason))),
					),
				),
			"A process going",
		).pipe(Effect.forkScoped)

		return {
			runUserAction: (id: ActionId, from: ActionSource) => runUserAction(id, from, true),
			runAgentAction: (id: ActionId) => runUserAction(id, "Ui", false),
			requestQuit: () => void runFork(requestQuit),
			showToast: (kind: ToastKind) => toasts.show(kind),
			run,
			state,
			agentState,
			privateOnScreen: () => current().private,
			isPrivateTab: (id: TabId) => tabs.get(id)?.profile.private === true,
			hasAgentGroup: (id: GroupId) => {
				const group = groups.all().find((each) => each.id === id)
				return (
					group !== undefined && !group.tabs.some((tab) => tabs.get(tab)?.profile.private === true)
				)
			},
			window,
			activateExtension,
			extensionPopupBounds: extensionPopups.bounds,
			onPopup: extensionPopups.onPopup,
			session: () => current().session,
			sessionOf: (id: TabId | undefined) => {
				const owner = (id === undefined ? undefined : tabs.get(id)?.profile) ?? current()
				return (owner.private ? publicProfile() : owner).session
			},
			contentsOf: (id: TabId) => (tabs.get(id)?.profile.private === true ? undefined : contentsOf(id)),
			hasTabs: () => tabs.size > 0,
			activeTabId: () => (current().private ? null : current().activeTabId),
			openTab: (url: string, activate: boolean, zone: TabZone) =>
				openTab(current(), url, activate, zone).id,
			select,
			selectTabAt,
			selectProfileAt,
			close: (id: TabId) => close(id, false),
			move,
			setSitePermission: sitePermissions.set,
			zoomSite,
			setSiteMuted,
			mods: () => current().mods,
			boosts: () => current().boosts,
			saveBoost: (boost: Boost) => boostPages.saveBoost(boost, current()),
			boostForHost: (host: string) => boostPages.boostForHost(host, current()),
			deleteBoost: (id: BoostId) => boostPages.deleteBoost(id, current()),
			clearSiteData,
			setExtensionPinned,
			installExtension: (id: string) => publicProfile().session.extensions.install(id),
			uninstallExtension: (id: string) => current().session.extensions.uninstall(id),
			extensionLogs: (id: string, since: number) => current().session.extensions.logs(id, since),
			onDownload: downloadBucket.admitWith,
			setAgent,
			createGroup: groups.createGroup,
			addToGroup: groups.addToGroup,
			ungroup: groups.ungroup,
			closeGroup: (id: GroupId) => groups.closeGroup(id, false),
			groupOf: groups.groupOf,
			onChange: runtime.onChange,
			onStopAgents: agentControl.onStopAgents,
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(browserServices))
}
