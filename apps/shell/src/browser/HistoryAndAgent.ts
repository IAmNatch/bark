/**
 * History, palette memory, search suggestions, imports (Arc & Chromium), feedback sheet, encrypted
 * folder sync status, agent control state, default-browser checks, and CLI installation.
 */
import { Desktop } from "@bark/engine/desktop"
import {
	type AgentState,
	ArcImport,
	type ArcItem,
	type ArcLibrary,
	type BrowsingData,
	Channel,
	ChromiumImport,
	clearedSince,
	describeVisit,
	forgetHistorySince,
	forgetPage,
	forgetPicksOf,
	type HistoryEntry,
	keepSwitchesOf,
	noteSwitch,
	Overlay,
	type PaletteMemory,
	recordVisit,
	type ShellCommand,
	type TabId,
	VisitPage,
} from "@bark/protocol"
import { Context, Effect, Layer, Predicate, Schema } from "effect"
import { Arc } from "../arc-import.ts"
import { archiveLanding } from "../arc.ts"
import { ArchiveStore } from "../archive.ts"
import { historyOf, live, type OpenTab, type Profile } from "../browser-model.ts"
import { Chromium } from "../chromium-import.ts"
import { CommandLineTool, MCP_ADD_COMMAND } from "../cli-install.ts"
import { Feedback } from "../feedback.ts"
import { makeImportSheet } from "../imports.ts"
import { atPin, samePage, SETTLING_HOME_MS } from "../pinned-page.ts"
import { SearchSuggest } from "../search-suggest.ts"
import { Telemetry } from "../telemetry.ts"
import { BrowserPrefs } from "./BrowserPrefs.ts"
import { BrowserRuntime } from "./BrowserRuntime.ts"
import { makeFeedbackSheet } from "./feedback-sheet.ts"
import { makeImportRuns } from "./import-runs.ts"
import { PageLifecycle } from "./PageLifecycle.ts"
import { ProfileRegistry } from "./ProfileRegistry.ts"
import { makeSearchSuggestions } from "./search-suggestions.ts"
import { SiteControls } from "./SiteControls.ts"
import { makeBrowserSync } from "./sync.ts"
import { TabStore } from "./TabStore.ts"
import { WindowChrome } from "./WindowChrome.ts"

const encodeVisitPage = Schema.encodeSync(VisitPage)

export class HistoryAndAgent extends Context.Service<HistoryAndAgent>()("bark/browser/HistoryAndAgent", {
	make: Effect.gen(function* () {
		const runtime = yield* BrowserRuntime
		const browserPrefs = yield* BrowserPrefs
		const chrome = yield* WindowChrome
		const profileRegistry = yield* ProfileRegistry
		const tabStore = yield* TabStore
		const pageLifecycle = yield* PageLifecycle
		const siteControls = yield* SiteControls
		const desktop = yield* Desktop
		const arc = yield* Arc
		const chromium = yield* Chromium
		const archiveStore = yield* ArchiveStore
		const telemetry = yield* Telemetry
		const commandLineTool = yield* CommandLineTool
		// Ensure Feedback and SearchSuggest are present in layer context for sub-factories.
		yield* Feedback
		yield* SearchSuggest

		const { engine, clock, runFork, tearingDown, publish } = runtime
		const { initialAgentEnabled, prefs, changeLayout, saveAgentEnabled } = browserPrefs
		const { window, overlayView, iconUrl, toasts, overlays, notify } = chrome
		const { profiles, current, saveProfiles, themeStore, startProfile, lifecycle } = profileRegistry
		const { tabs, tabPersistence, views, active, keepRendering, layout, addSleepingTab } = tabStore
		const { downloads } = siteControls

		let agent: AgentState = {
			enabled: initialAgentEnabled,
			clients: 0,
			driving: [],
		}

		const isDriven = (id: TabId) => agent.driving.includes(id)

		const setAgent = (next: Pick<AgentState, "clients" | "driving">) => {
			if (next.clients > agent.clients) telemetry.record({ name: "agent_connected", attributes: {} })
			const before = new Set(agent.driving)
			const after = new Set(next.driving.filter((id) => tabs.has(id)))
			agent = { ...agent, clients: next.clients, driving: [...after] }
			for (const id of before) if (!after.has(id)) keepRendering(id, false)
			for (const id of after) if (!before.has(id)) keepRendering(id, true)
			if (before.size !== after.size || [...after].some((id) => !before.has(id))) layout()
			publish()
		}

		const toggleAgentControl = () => {
			agent = { ...agent, enabled: !agent.enabled }
			saveAgentEnabled(agent.enabled)
			publish()
		}

		const stopAgents = () => {
			runtime.notifyStopAgents()
		}

		/** The journal's id for the visit each tab is on, which a rewrite in place or a title updates. */
		const visitIds = new WeakMap<OpenTab, number>()
		const changeHistory = (owner: Profile, history: ReadonlyArray<HistoryEntry>) => {
			if (history === owner.history || owner.private) return
			owner.history = history
			tabPersistence.historyChanged(owner)
		}

		const changePalette = (owner: Profile, palette: PaletteMemory) => {
			if (palette === owner.palette || owner.private) return
			owner.palette = palette
			tabPersistence.paletteChanged(owner)
		}

		const noteTabSwitch = (owner: Profile, id: TabId) => {
			const open = new Set(
				[...tabs.values()].filter((each) => each.profile === owner).map((each) => each.id),
			)
			changePalette(
				owner,
				keepSwitchesOf(noteSwitch(owner.palette, id, clock.currentTimeMillisUnsafe()), open),
			)
		}

		const remember = (open: OpenTab, url: string, title: string, inPage: boolean, replace?: boolean) => {
			const previous = open.visited
			const before = open.committed
			open.visited = url
			open.url = url
			const now = clock.currentTimeMillisUnsafe()
			if (!inPage) {
				if (open.homing && open.pin !== null)
					open.pin = { ...open.pin, landed: samePage(url, open.pin.url) ? null : url }
				open.homing = false
				open.homeUntil = open.pin !== null && atPin(open.pin, url) ? now + SETTLING_HOME_MS : 0
			} else if (
				open.pin !== null &&
				now <= open.homeUntil &&
				previous !== null &&
				atPin(open.pin, previous) &&
				!atPin(open.pin, url)
			) {
				open.pin = { ...open.pin, landed: url }
				open.homeUntil = 0
			}
			tabPersistence.changed(open.profile)
			open.committed = historyOf(open)
			// A rewrite in place keeps Back and Forward as they were; a new page within it (`pushState`, a
			// fragment) adds an entry, and going Back or Forward moves along them.
			// The engine says when it knows (`replaceState`); otherwise Back and Forward staying as they were does.
			const rewritten =
				replace ??
				(inPage &&
					before !== null &&
					open.committed !== null &&
					before.index === open.committed.index &&
					before.entries.length === open.committed.entries.length)
			const replacing = rewritten && previous !== null ? previous : undefined
			if (open.profile.journal) {
				try {
					const id = open.profile.journal.record(
						url,
						title,
						now,
						rewritten ? visitIds.get(open) : undefined,
					)
					if (id === undefined) visitIds.delete(open)
					else visitIds.set(open, id)
				} catch {
					void runFork(Effect.logWarning("Could not save a visit"))
				}
			}
			changeHistory(
				open.profile,
				recordVisit(open.profile.history, { url, title, favicon: null }, now, replacing),
			)
		}

		const describePage = (
			open: OpenTab,
			page: { readonly url: string; readonly title: string; readonly favicon: string | null },
		) => {
			const owner = open.profile
			try {
				const id = visitIds.get(open)
				if (id !== undefined && page.title) owner.journal?.describe(page.url, page.title, id)
			} catch {
				void runFork(Effect.logWarning("Could not update a visit"))
			}
			changeHistory(
				owner,
				describeVisit(owner.history, {
					...page,
					favicon: page.favicon?.startsWith("data:") === true ? null : page.favicon,
				}),
			)
		}

		/** The History sheet's page of visits, or the page after one is forgotten, sent to the overlay. */
		const showVisits = (
			command: Extract<ShellCommand, { readonly _tag: "QueryVisits" | "ForgetVisit" }>,
		) => {
			const cur = current()
			const shown = overlays.current()
			if (!Overlay.guards.History(shown) || cur.private || command.profile !== cur.id) return
			const { request, filter } = command
			const journal = cur.journal
			let page: VisitPage
			try {
				if (!journal) throw Error("History unavailable")
				if (command._tag === "ForgetVisit") {
					const removed = journal.remove(command.id)
					cur.history = journal.recent(cur.history)
					if (!tabPersistence.flushHistory(cur)) throw Error("Could not clear the history cache")
					if (removed !== undefined && !cur.history.some((entry) => entry.url === removed))
						changePalette(cur, forgetPicksOf(cur.palette, new Set([removed])))
				}
				page = { profile: cur.id, request, failed: false, ...journal.page(filter) }
			} catch {
				page = { profile: cur.id, request, failed: true, rows: [], total: 0, offset: 0 }
			}
			overlayView.page.send(Channel.visitPage, encodeVisitPage(page))
		}

		const deleteHistoryEntry = (url: string) => {
			const cur = current()
			// The journal forgets the page too, or the next refill of the cache would bring it back.
			let next = forgetPage(cur.history, url)
			if (cur.journal) {
				try {
					cur.journal.forget(url)
					next = cur.journal.recent(cur.history)
				} catch {
					void runFork(Effect.logWarning("Could not forget a page's visits"))
				}
			}
			if (!cur.private) {
				cur.history = next
				tabPersistence.flushHistory(cur)
				publish()
			}
			// Nor is the page boosted for what was typed to reach it, if it is visited again.
			changePalette(cur, forgetPicksOf(cur.palette, new Set([url])))
		}

		const clearBrowsingData = (owner: Profile, data: BrowsingData) => {
			const since = clearedSince(data.range, clock.currentTimeMillisUnsafe())
			if (data.history) {
				if (!owner.private) {
					try {
						if (!owner.journal) throw Error("History unavailable")
						owner.journal.clear(since)
						owner.history = owner.journal.recent(owner.history)
						if (!tabPersistence.flushHistory(owner)) throw Error("History cache unavailable")
					} catch {
						owner.history = forgetHistorySince(owner.history, since)
						tabPersistence.flushHistory(owner)
						void runFork(
							desktop.ask(window, {
								kind: "Warning",
								message: "Browsing history may not be fully cleared",
								detail: "Bark could not update the history database or its cache. Check disk space and try again.",
							}),
						)
					}
				}
				const kept = new Set(owner.history.map(({ url }) => url))
				const gone = new Set(owner.palette.picks.flatMap(({ url }) => (kept.has(url) ? [] : [url])))
				changePalette(
					owner,
					data.range === "AllTime"
						? { ...owner.palette, picks: [] }
						: forgetPicksOf(owner.palette, gone),
				)
				if (data.range === "AllTime") {
					owner.dispatch({ _tag: "ForgetClosed" })
					for (const open of tabs.values()) {
						if (open.profile !== owner) continue
						live(open)?.forgetHistory()
						open.history = null
						open.committed = null
					}
					tabPersistence.changed(owner)
					tabPersistence.save(owner)
				}
			}
			if (data.downloads) downloads.forgetSince(since)
			const clearing = [
				data.cookies ? owner.session.clearSiteData : Effect.void,
				data.cache ? owner.session.clearCache : Effect.void,
			]
			void runFork(
				Effect.all(clearing, { concurrency: "unbounded", discard: true }).pipe(
					Effect.catch((error) => Effect.logWarning("Could not clear browsing data", error)),
					Effect.withSpan("Browser.clearBrowsingData"),
				),
			)
			publish()
		}

		const searchSuggestions = yield* makeSearchSuggestions({
			prefs,
			isPrivate: () => current().private,
			currentOverlay: () => overlays.current(),
			overlayPage: () => overlayView.page,
			runFork,
		})

		const arcImport = yield* makeImportSheet<ArcImport>({
			tag: "ArcImport",
			scanning: ArcImport.cases.Scanning.make({}),
			scan: Effect.gen(function* () {
				const cur = current()
				const found = yield* arc.readLibrary(
					new Set(cur.session.extensions.list().map(({ id }) => id)),
				)
				if (!Predicate.isTagged(found, "Ready")) return found
				const { library } = found
				return ArcImport.cases.Ready.make({
					library: {
						...library,
						extensions: engine.capabilities.extensions ? library.extensions : [],
						archived: cur.private
							? 0
							: archiveLanding(
									library.spaces,
									(yield* arc.readArchive).tabs,
									profiles,
									cur,
									(each) => archiveStore.of(each.id).tabs,
								),
					},
				})
			}),
			overlay: overlays.current,
			overlayExiting: overlays.exiting,
			publish,
		})

		const chromiumImport = yield* makeImportSheet<ChromiumImport>({
			tag: "ChromiumImport",
			scanning: ChromiumImport.cases.Scanning.make({}),
			scan: chromium.scan,
			overlay: overlays.current,
			overlayExiting: overlays.exiting,
			publish,
		})

		const shownLibrary = (library: ArcLibrary): ArcLibrary => {
			const cur = current()
			const item = (each: ArcItem): ArcItem => ({
				...each,
				favicon: iconUrl(each.favicon, cur.session),
			})
			return {
				...library,
				favorites: library.favorites.map(item),
				spaces: library.spaces.map((space) => ({
					...space,
					pinned: space.pinned.map(item),
					today: space.today.map(item),
				})),
				extensions: library.extensions.map((each) => ({
					...each,
					icon: iconUrl(each.icon, cur.session),
				})),
			}
		}

		const shownArcImport = (progress: ArcImport | null) =>
			Predicate.isTagged(progress, "Ready")
				? ArcImport.cases.Ready.make({ library: shownLibrary(progress.library) })
				: progress

		const importRuns = yield* makeImportRuns({
			current,
			profiles,
			tabs,
			arcImport,
			chromiumImport,
			tearingDown,
			openOverlay: overlays.open,
			addSleepingTab,
			changeHistory,
			prefs,
			changeLayout,
			showTabs: views.showTabs,
			arcThemesIn: themeStore.arcThemesIn,
			addThemes: themeStore.add,
			startProfile: (meta) =>
				Effect.suspend(() => startProfile(meta())).pipe(lifecycle.starts.withPermit),
			saveProfiles,
			publish,
		})

		const feedbackSheet = yield* makeFeedbackSheet({
			about: {
				version: desktop.version,
				platform: desktop.platform,
				engine: engine.version,
				runtimeVersions: engine.runtimeVersions,
			},
			extensions: () => current().session.extensions.list().length,
			profiles: () => profiles.filter((each) => !each.private).length,
			active,
			overlays,
			closeOverlay: overlays.close,
			sent: () => toasts.show("SentFeedback"),
			runFork,
		})

		const browserSync = makeBrowserSync(() => current().private)

		let defaultBrowser = yield* desktop.isDefaultBrowser

		const refreshDefaultBrowser = () =>
			void runFork(
				desktop.isDefaultBrowser.pipe(
					Effect.map((now) => {
						if (now === defaultBrowser) return
						defaultBrowser = now
						publish()
					}),
				),
			)

		const makeDefaultBrowser = () =>
			void runFork(desktop.makeDefaultBrowser.pipe(Effect.andThen(Effect.sync(refreshDefaultBrowser))))

		const installCommandLineTool = () =>
			void runFork(
				Effect.gen(function* () {
					if (!desktop.isPackaged)
						return yield* notify(
							"The bark command comes with the installed app",
							"In this workspace, run it with “bun apps/cli/src/main.ts” or build it with “bun run build” in apps/cli.",
						)
					const cli = yield* commandLineTool.install(desktop.resourcesPath, desktop.platform)
					if (!cli.linked)
						return yield* notify(
							"The bark command comes with Bark",
							`It is at ${cli.path}. Add its folder to your PATH, then “bark --help” lists what it does. To give Claude Code Bark's tools, run:\n\n${MCP_ADD_COMMAND}`,
						)
					const response = yield* desktop.ask(window, {
						kind: "Info",
						message: "The bark command line tool is installed",
						detail: `It is at ${cli.path}. “bark --help” lists what it does. To give Claude Code Bark's tools, run:\n\n${MCP_ADD_COMMAND}`,
						buttons: ["Copy MCP Command", "Done"],
						defaultButton: 0,
						cancelButton: 1,
					})
					if (response === 0) desktop.writeText(MCP_ADD_COMMAND)
				}).pipe(
					Effect.catchTags({
						CliInstallCancelled: () => Effect.void,
						CliInstallFailed: ({ message }) =>
							desktop.ask(window, {
								kind: "Warning",
								message: "The bark command line tool was not installed",
								detail: message,
							}),
					}),
				),
			)

		// Register hooks into lower tiers.
		chrome.registerHooks({
			suggestions: searchSuggestions.stop,
			exited: () => {
				arcImport.forget()
				chromiumImport.forget()
			},
		})

		tabStore.registerHooks({
			isDriven,
			forgetDriven: (id) => {
				agent = { ...agent, driving: agent.driving.filter((each) => each !== id) }
			},
			drivenTabs: () => agent.driving,
			noteTabSwitch,
		})

		pageLifecycle.registerHooks({
			remember,
			describePage,
			isDriven,
		})

		siteControls.registerHooks({
			isDriven,
		})

		return {
			agent: () => agent,
			isDriven,
			setAgent,
			toggleAgentControl,
			stopAgents,
			changeHistory,
			changePalette,
			noteTabSwitch,
			remember,
			describePage,
			showVisits,
			deleteHistoryEntry,
			clearBrowsingData,
			searchSuggestions,
			arcImport,
			chromiumImport,
			shownArcImport,
			importRuns,
			feedbackSheet,
			browserSync,
			isDefaultBrowser: () => defaultBrowser,
			makeDefaultBrowser,
			refreshDefaultBrowser,
			installCommandLineTool,
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
