/**
 * Per-site controls, privacy, media, find-in-page, downloads, and sleep/archive management: owns
 * `siteDarkMode`, `blockedCounts`, `sitePermissions`, `signIns`, `syncPrompt`, `find`, `mediaControls`,
 * `downloadBucket`, `sleepAndArchive`, zoom/mute/clear/share/capture, and `siteOf`/`nowPlaying`.
 */
import { shownIdsOf } from "@bark/browser-state"
import { type Page, WindowHost } from "@bark/engine"
import { Desktop } from "@bark/engine/desktop"
import {
	boostFor,
	boostHostOf,
	type Credentials,
	type NowPlaying,
	Overlay,
	type Rect,
	type SignInPrompt,
	type Site,
	type TabId,
	type ZoomDirection,
	zoomed,
} from "@bark/protocol"
import { Context, Effect, Layer, Match, Option } from "effect"
import { join } from "node:path"
import { ArchiveStore } from "../archive.ts"
import { blockingHostOf, ContentBlocking } from "../blocking/content-blocking.ts"
import { darkSitesFile, live, sitePermissionsFile, titleOf, urlOf } from "../browser-model.ts"
import { framesMedia, nowPlayingOf, playingTabs } from "../now-playing.ts"
import { encodeDecisions, originOf, permissionsFor } from "../permissions.ts"
import { savedDarkSites } from "../saved.ts"
import { makeSignIns } from "../sign-ins.ts"
import { Storage } from "../storage.ts"
import { BrowserPrefs } from "./BrowserPrefs.ts"
import { BrowserRuntime } from "./BrowserRuntime.ts"
import { makeDownloadBucket } from "./download-bucket.ts"
import { makeFind } from "./find.ts"
import { makeMediaControls } from "./media-controls.ts"
import { takesNoKeyboard } from "./overlay.ts"
import { PageLifecycle } from "./PageLifecycle.ts"
import { ProfileRegistry } from "./ProfileRegistry.ts"
import { SecondaryWindows } from "./SecondaryWindows.ts"
import { makeSiteDarkMode } from "./site-dark-mode.ts"
import { makeSitePermissions } from "./site-permissions.ts"
import { makeSleepAndArchive } from "./sleep-and-archive.ts"
import { TabStore } from "./TabStore.ts"
import { WindowChrome } from "./WindowChrome.ts"

interface SiteControlsHooks {
	readonly isDriven?: (id: TabId) => boolean
}

export class SiteControls extends Context.Service<SiteControls>()("bark/browser/SiteControls", {
	make: Effect.gen(function* () {
		const runtime = yield* BrowserRuntime
		const browserPrefs = yield* BrowserPrefs
		const chrome = yield* WindowChrome
		const profileRegistry = yield* ProfileRegistry
		const tabStore = yield* TabStore
		const pageLifecycle = yield* PageLifecycle
		const secondaryWindows = yield* SecondaryWindows
		const desktop = yield* Desktop
		const storage = yield* Storage
		const blocking = yield* ContentBlocking
		const windowHost = yield* WindowHost
		// Ensure ArchiveStore is present in layer context for makeSleepAndArchive.
		yield* ArchiveStore

		const { engine, tabEngines, clock, runFork, write, tearingDown, publish, publishNow } = runtime
		const { prefs, changeLayout, appearance } = browserPrefs
		const { window, overlayView, iconUrl, toasts, overlays, menus } = chrome
		const { profiles, current, privateTo } = profileRegistry
		const {
			tabs,
			tabPersistence,
			tabIdOf,
			pageOf,
			ownerOf,
			shownTab,
			active,
			isShown,
			drivenOrOpenedByDriven,
			addTab,
			select,
			closeAll,
		} = tabStore
		const { engineAsks, closePage, isClosing } = pageLifecycle
		const { floatingVideos, peekCard, littleArcs, pagePlaying, openPages } = secondaryWindows

		const REQUIRED_HOOKS: ReadonlyArray<keyof SiteControlsHooks> = ["isDriven"]
		const registered = new Set<string>()
		let isDriven: (id: TabId) => boolean = () => false
		const registerHooks = (next: SiteControlsHooks) => {
			for (const [key, value] of Object.entries(next)) if (value !== undefined) registered.add(key)
			if (next.isDriven) isDriven = next.isDriven
		}
		const verifyHooks = () => {
			const missing = REQUIRED_HOOKS.filter((name) => !registered.has(name))
			if (missing.length > 0)
				throw new Error(`SiteControls missing required hooks: ${missing.join(", ")}`)
		}

		const siteDarkMode = makeSiteDarkMode({
			darkenInDarkAppearance: () => prefs().darkenInDarkAppearance,
			setDarkenInDarkAppearance: (enabled) => changeLayout({ darkenInDarkAppearance: enabled }),
			darkAppearance: () => appearance() === "Dark",
			active,
			ownerOf,
			openPages,
			save: (owner, next) => write(darkSitesFile(owner), savedDarkSites.write(next)),
			publish,
		})

		const blockedCounts = new Map<TabId, number>()

		const siteBlockingOf = (contents: Page, url: string) => {
			const host = blockingHostOf(url)
			const tab = tabIdOf(contents)
			if (!blocking.isOn() || host === null || tab === undefined) return undefined
			const counted = tabEngines.countsBlocked(tabs.get(tab)?.view)
			const on = !blocking.isPaused(ownerOf(contents), url)
			return { host, on, blocked: blockedCounts.get(tab) ?? 0, counted }
		}

		const signIns = makeSignIns()

		const signInShown = (): SignInPrompt | null => {
			const shown = shownTab()
			const request = shown === undefined ? undefined : signIns.first(shown.id)
			if (request === undefined) return null
			const { id, host, realm, proxy } = request
			return { id, host, realm, proxy }
		}

		const syncPrompt = () => {
			if (tearingDown()) return
			engineAsks.prune()
			const shown = shownTab()
			const signing = shown !== undefined && signIns.first(shown.id) !== undefined
			const waiting = shown !== undefined && sitePermissions.waiting(shown.id)
			const askingEngine = !waiting && engineAsks.shown() !== null
			const over = overlays.current()
			if (signing && (over === null || takesNoKeyboard(over)))
				return overlays.open(Overlay.cases.SignIn.make({}))
			const ask = () => overlays.open(Overlay.cases.PermissionPrompt.make({}), false)
			const askEngine = () => overlays.open(Overlay.cases.EnginePrompt.make({}), false)
			Match.value(overlays.current()).pipe(
				Match.when(null, waiting ? ask : askingEngine ? askEngine : publish),
				Match.tag("SignIn", signing ? publish : overlays.close),
				Match.tag("PermissionPrompt", waiting ? publish : overlays.close),
				Match.tag("EnginePrompt", askingEngine ? publish : overlays.close),
				Match.orElse(publish),
			)
		}

		const sitePermissions = makeSitePermissions({
			profile: current,
			tabs,
			tabIdOf,
			littleArcs,
			shownTab,
			active,
			ownerOf,
			tearingDown,
			save: (owner, next) => write(sitePermissionsFile(owner), encodeDecisions(next)),
			syncPrompt,
			syncLittlePrompts: () => secondaryWindows.littleArcWindows.syncLittlePrompts(),
			publish,
		})

		const siteOf = (contents: Page): Site => {
			const url = contents.url()
			const origin = originOf(url)
			const siteBlocking = siteBlockingOf(contents, url)
			return {
				...(siteBlocking !== undefined && { blocking: siteBlocking }),
				origin,
				permissions: permissionsFor(current().decisions, origin),
				muted: contents.isMuted(),
				...siteDarkMode.of(contents),
				zoom: Math.round(contents.zoom() * 100),
				boostHost: boostHostOf(url),
				boost: boostFor(ownerOf(contents).boosts, url) ?? null,
			}
		}

		const activeSite = (): Site | null => {
			const contents = active()
			return contents === undefined ? null : siteOf(contents)
		}

		const openSiteControls = (anchor: Rect) =>
			active() === undefined
				? overlays.close()
				: overlays.toggle(Overlay.cases.SiteControls.make({ anchor }))

		const find = makeFind({
			overlay: overlays.current,
			setOverlay: overlays.replace,
			openOverlay: overlays.open,
			focusOverlay: () => overlayView.page.focus(),
			activeTab: () => current().activeTabId,
			pageOf,
		})

		const zoomSite = (direction: ZoomDirection, contents = active()) => {
			if (contents === undefined) return
			contents.setZoom(zoomed(Math.round(contents.zoom() * 100), direction) / 100)
			publish()
		}

		const zoomShown = (direction: ZoomDirection) => {
			const contents = active()
			if (contents === undefined) return
			const zoom = zoomed(Math.round(contents.zoom() * 100), direction)
			contents.setZoom(zoom / 100)
			publish()
			toasts.showZoom(zoom)
		}

		const setSiteMuted = (contents: Page, muted: boolean) => {
			contents.setMuted(muted)
			publish()
		}

		const toggleSiteBlocking = () => {
			const contents = active()
			const host = contents === undefined ? null : blockingHostOf(contents.url())
			if (contents === undefined || host === null) return
			runFork(
				blocking.togglePaused(ownerOf(contents), contents.url()).pipe(
					Effect.andThen(
						Effect.sync(() => {
							if (!contents.isDestroyed()) contents.reload()
							publish()
						}),
					),
				),
			)
		}

		const toggleSiteMuted = () => {
			const contents = active()
			if (contents !== undefined) setSiteMuted(contents, !contents.isMuted())
		}

		const mediaControls = makeMediaControls({
			tabs,
			looseViews: () => {
				const peek = peekCard.current()
				return [
					...[...littleArcs.values()].map((little) => little.view),
					...(peek === null ? [] : [peek.view]),
				]
			},
			pictureInPicture: engine.capabilities.pictureInPicture,
			pictureInPicturedByHand: floatingVideos.forget,
			setMuted: setSiteMuted,
			paused: (count) => toasts.show("PausedMedia", { count }),
			runFork,
			publish,
		})

		const nowPlaying = (): ReadonlyArray<NowPlaying> => {
			const playing = playingTabs(
				[...tabs.values()].flatMap((open) => {
					const contents = live(open)
					return contents === undefined
						? []
						: [
								{
									id: open.id,
									title: titleOf(open),
									url: urlOf(open),
									favicon: iconUrl(open.favicon, open.profile.session),
									audible: contents.isAudible(),
									muted: contents.isMuted(),
									heardAt: open.heardAt,
									media: open.media,
									mediaAt: open.mediaAt,
									frameMedia: framesMedia(open.frameMedia.values()),
								},
							]
				}),
				shownIdsOf(current()),
			)
			const artwork = (src: string) => (/^https?:\/\//i.test(src) && src.length <= 4096 ? src : null)
			return playing.map((tab) => nowPlayingOf(tab, artwork))
		}

		const downloadBucket = yield* makeDownloadBucket({
			window,
			overlayPage: () => overlayView.page,
			currentOverlay: overlays.current,
			openOverlay: overlays.open,
			closeOverlay: overlays.close,
			popupMenu: menus.popup,
			driven: drivenOrOpenedByDriven,
			sessionOf: (id) =>
				id === undefined ? current().session : profiles.find((each) => each.id === id)?.session,
			publish,
		})
		const { downloads } = downloadBucket

		const clearSiteData = (contents: Page) =>
			Effect.suspend(() => {
				const origin = originOf(contents.url())
				if (origin === null) return Effect.void
				return ownerOf(contents)
					.session.clearData(origin)
					.pipe(
						Effect.catch((error) => Effect.logWarning("Could not clear the site's data", error)),
						Effect.andThen(
							Effect.sync(() => {
								if (!contents.isDestroyed()) contents.reload()
							}),
						),
					)
			})

		const shareSite = (x: number, y: number) => {
			const contents = active()
			if (contents === undefined) return
			overlays.close()
			desktop.share(window, contents.url(), x, y)
		}

		const captureSite = Effect.gen(function* () {
			const contents = active()
			if (contents === undefined) return false
			const image = yield* contents.capture.pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()))
			if (Option.isNone(image)) return false
			const png = image.value
			yield* Effect.ignore(desktop.writePng(png))
			const taken = new Date().toLocaleString("sv-SE").replaceAll(":", ".").replace(" ", " at ")
			const file = join(desktop.path("downloads"), `Bark Screenshot ${taken}.png`)
			if (yield* storage.write(file, png)) downloads.addFile(file, privateTo(current()))
			return true
		}).pipe(Effect.withSpan("Browser.captureSite"))

		const sleepAndArchive = yield* makeSleepAndArchive({
			profile: current,
			profiles,
			tabs,
			littleArcs,
			now: () => clock.currentTimeMillisUnsafe(),
			tearingDown,
			memory: () => desktop.memory?.(),
			processMemory: () => desktop.processMemory?.(),
			memorySaver: () => prefs().memorySaver,
			isShown,
			isDriven: (id) => isDriven(id),
			closing: isClosing,
			pictured: floatingVideos.pictured,
			playing: (contents) => pagePlaying.get(contents) === true,
			focused: (little) => little.window === windowHost.focusedWindow(),
			closePage,
			closeAll,
			closeArchive: () => overlays.closeIfShowing("Archive"),
			select,
			addTab,
			changed: tabPersistence.changed,
			runFork,
			publish,
			publishState: Effect.sync(publishNow),
		})

		// Register SiteControls hooks into lower tiers.
		chrome.registerHooks({
			find: find.stop,
			syncPrompt,
		})

		secondaryWindows.registerHooks({
			darken: siteDarkMode.darken,
			littlePrompt: sitePermissions.shownIn,
			littlePromptsLeft: sitePermissions.forgetIn,
			littlePromptsMoved: sitePermissions.moveToTab,
			littlePromptDismissed: sitePermissions.dismissShownIn,
			littleFramesLeft: sitePermissions.dropLeftFramesIn,
		})

		tabStore.registerHooks({
			findTab: find.tab,
			syncPrompt,
		})

		pageLifecycle.registerHooks({
			darken: siteDarkMode.darken,
			dismissPermissionPrompt: sitePermissions.dismissShown,
			forgetSitePermissions: sitePermissions.forget,
			dropLeftFrames: sitePermissions.dropLeftFrames,
			forgetSignIns: signIns.forget,
			syncPrompt,
			deleteBlockedCount: (tab) => {
				blockedCounts.delete(tab)
			},
			incrementBlockedCount: (tab) => {
				blockedCounts.set(tab, (blockedCounts.get(tab) ?? 0) + 1)
			},
			findTab: find.tab,
			stopFinding: find.stop,
			foundInPage: find.found,
			seekMedia: mediaControls.seek,
		})

		profileRegistry.registerHooks({
			requestPermission: (owner, request) => sitePermissions.request(owner, request),
			checkPermission: (owner, check) => sitePermissions.check(owner, check),
			signIn: ({ page, host, realm, proxy }) =>
				Effect.callback<Option.Option<Credentials>>((resume) => {
					const tab = tabIdOf(page)
					if (tab === undefined) return resume(Effect.succeedNone)
					signIns.add({ tab, host, realm, proxy }, (username, password) =>
						resume(
							Effect.succeed(
								username === undefined || password === undefined
									? Option.none()
									: Option.some({ username, password }),
							),
						),
					)
					syncPrompt()
				}),
			download: (item, id, priv) => downloads.track(item, id, priv),
			forgetPrivate: (id) => {
				downloads.forgetPrivate(id)
				blocking.forgetPrivate(id)
			},
		})

		return {
			registerHooks,
			verifyHooks,
			siteDarkMode,
			sitePermissions,
			signIns,
			signInShown,
			syncPrompt,
			siteOf,
			activeSite,
			openSiteControls,
			find,
			zoomSite,
			zoomShown,
			setSiteMuted,
			toggleSiteBlocking,
			toggleSiteMuted,
			mediaControls,
			nowPlaying,
			downloadBucket,
			downloads,
			clearSiteData,
			shareSite,
			captureSite,
			sleepAndArchive,
		}
	}),
}) {
	static readonly layer = Layer.effect(this, this.make)
}
