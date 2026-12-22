/**
 * Importing from Arc and from Chrome and its kind: opening their sheets (and the intro's onboarding, which
 * offers them), and bringing over what the user chose into the profiles, as profiles, sleeping tabs,
 * folders, splits, history, cookies, extensions and the Archive. The sheets' own state (`imports.ts`) is the
 * browser's; this runs the imports into it.
 */
import { joinedSiteSearches } from "@bark/protocol"
import type { LayoutPrefs } from "@bark/browser-state/layout-prefs"
import { placeInPath } from "@bark/browser-state/pinned"
import {
	ArcImport,
	arcSpaceHasTabs,
	type ArcImportStep,
	type ArcItem,
	type ArcLibrary,
	type ArcSelection,
	ChromiumImport,
	type ChromiumImportStep,
	type ChromiumSelection,
	FolderId,
	type HistoryEntry,
	MAX_SPLIT_TABS,
	Overlay,
	ProfileIcon,
	ProfileId,
	SplitId,
	type SplitOrientation,
	type TabId,
	type TabZone,
	type Theme,
	nextProfileIcon,
	nextProfileTheme,
} from "@bark/protocol"
import { randomUUID } from "node:crypto"
import { Effect, Option, Predicate } from "effect"
import { type ArcArchived, archiveHomes, importPlan, latestArchived, spaceHomes, splitSizes } from "../arc.ts"
import { Arc } from "../arc-import.ts"
import { arcThemeId } from "../arc-themes.ts"
import { ARCHIVE_LIMIT, ArchiveStore } from "../archive.ts"
import { type OpenTab, type Profile, type SleepingTab, urlOf } from "../browser-model.ts"
import { bookmarksPlan, placeBookmarks } from "../chromium.ts"
import { Chromium } from "../chromium-import.ts"
import type { makeImportSheet } from "../imports.ts"
import type { ProfileMeta } from "../profiles.ts"

type ImportSheet<S> = Effect.Success<ReturnType<typeof makeImportSheet<S>>>

export interface ImportRunsOptions {
	readonly arcImport: ImportSheet<ArcImport>
	readonly chromiumImport: ImportSheet<ChromiumImport>
	readonly tabs: ReadonlyMap<TabId, OpenTab>
	readonly profiles: ReadonlyArray<Profile>
	/** The profile on screen. */
	readonly current: () => Profile
	readonly tearingDown: () => boolean
	readonly openOverlay: (next: Overlay) => void
	/** Adds a tab, asleep, to the profile's zone, at `index` or the zone's top. */
	readonly addSleepingTab: (owner: Profile, zone: TabZone, page: SleepingTab, index?: number) => TabId
	readonly changeHistory: (owner: Profile, history: ReadonlyArray<HistoryEntry>) => void
	readonly prefs: () => LayoutPrefs
	readonly changeLayout: (patch: Partial<LayoutPrefs>) => boolean
	/** Puts the tabs on screen again, a split that came on screen with them. */
	readonly showTabs: () => void
	/** Arc's themes in the file, or none when it is missing or is not Arc's sidebar. */
	readonly arcThemesIn: (file: string) => Effect.Effect<Option.Option<ReadonlyArray<Theme>>>
	readonly addThemes: (added: ReadonlyArray<Theme>) => void
	/**
	 * Makes the profile's directory, reads what it saved there, and starts it, one profile at a time: `meta`
	 * is asked once this one's turn has come, so it sees the profiles started before it.
	 */
	readonly startProfile: (
		meta: () => ProfileMeta,
	) => Effect.Effect<{ readonly owner: Profile; readonly ready: Effect.Effect<void> }>
	readonly saveProfiles: () => void
	readonly publish: () => void
}

export const makeImportRuns = Effect.fn("Browser.makeImportRuns")(function* ({
	arcImport,
	chromiumImport,
	tabs,
	profiles,
	current,
	tearingDown,
	openOverlay,
	addSleepingTab,
	changeHistory,
	prefs,
	changeLayout,
	showTabs,
	arcThemesIn,
	addThemes,
	startProfile,
	saveProfiles,
	publish,
}: ImportRunsOptions) {
	const arc = yield* Arc
	const chromium = yield* Chromium
	const archiveStore = yield* ArchiveStore

	/** Opens the sheet that imports from Arc and reads Arc into it, or shows the import that is running. */
	const openArcImport = () => {
		openOverlay(Overlay.cases.ArcImport.make({}))
		arcImport.rescan()
	}

	/** Opens the sheet that imports from Chrome and its kind and looks for them, or shows the running import. */
	const openChromiumImport = () => {
		openOverlay(Overlay.cases.ChromiumImport.make({}))
		chromiumImport.rescan()
	}

	/**
	 * Plays the intro. With `onboarding` it goes on into the first launch's steps, which offer what Arc
	 * and Chrome and its kind have, so they are read while the mark is built.
	 */
	const playIntro = (onboarding: boolean) => {
		openOverlay(Overlay.cases.Intro.make({ onboarding }))
		if (onboarding) {
			arcImport.rescan()
			chromiumImport.rescan()
		}
	}

	/**
	 * Brings over what the user chose of a profile of Chrome or its kind: its bookmarks as Pinned tabs,
	 * asleep, in the browser's folder (`placeBookmarks`), skipping addresses the profile has a tab on,
	 * then its history, joined to the profile's own. Importing again adds only what is new. Each part
	 * that fails is a problem the sheet lists; the other still comes over.
	 */
	const importFromChromium = (selection: ChromiumSelection) => {
		const scanned = chromiumImport.progress()
		if (!Predicate.isTagged(scanned, "Ready") || chromiumImport.importing() || current().private) return
		const source = scanned.profiles.find(({ id }) => id === selection.profileId)
		if (source === undefined) return
		// Everything goes to the profile on screen now, even if another is switched to meanwhile.
		const target = current()
		const progress = (step: ChromiumImportStep) =>
			chromiumImport.setProgress(ChromiumImport.cases.Importing.make({ step }))
		const present = () => !tearingDown() && profiles.includes(target)
		const program = Effect.gen(function* () {
			const problems: Array<string> = []
			let pinned = 0
			let skipped = 0
			let history = 0
			if (selection.bookmarks && source.bookmarks > 0) {
				progress("Bookmarks")
				const bookmarks = yield* chromium.readBookmarks(source.id).pipe(
					Effect.catchTag("ChromiumImportProblem", ({ message }) => {
						problems.push(message)
						return Effect.succeed([])
					}),
				)
				if (present()) {
					const plan = bookmarksPlan(
						bookmarks,
						new Set([...tabs.values()].filter((open) => open.profile === target).map(urlOf)),
					)
					const placed = plan.add.map((bookmark) => ({
						tab: addSleepingTab(target, "Pinned", bookmark),
						folders: bookmark.folders,
					}))
					target.dispatch({
						_tag: "SetPinned",
						tree: placeBookmarks(target.pinnedTree, placed, () => FolderId.make(randomUUID())),
					})
					pinned = plan.add.length
					skipped = plan.skipped
				}
			}
			if (selection.history && source.history) {
				progress("History")
				const imported = yield* chromium.readHistory(source.id).pipe(
					Effect.catchTag("ChromiumImportProblem", ({ message }) => {
						problems.push(message)
						return Effect.succeed([])
					}),
				)
				if (present()) {
					// Every visit goes into the profile's journal; `history.json` keeps the recent ones.
					yield* Effect.try(() => {
						if (!target.journal) throw Error("Unavailable history")
						history = target.journal.importVisits(imported)
						changeHistory(target, target.journal.recent(target.history))
					}).pipe(
						Effect.catch(() =>
							Effect.sync(() => {
								problems.push("Could not save the browsing history.")
							}),
						),
					)
				}
				// The keywords that search sites come with the history, joining the user's own: one they
				// already have a search for keeps theirs.
				const keywords = yield* chromium.readSiteSearches(source.id)
				if (present())
					void changeLayout({
						siteSearches: joinedSiteSearches(prefs().siteSearches, keywords),
					})
			}
			chromiumImport.setProgress(
				ChromiumImport.cases.Done.make({
					browser: source.browser,
					pinned,
					skipped,
					history,
					problems,
				}),
			)
		}).pipe(Effect.withSpan("Browser.importFromChromium"))
		chromiumImport.run(program)
	}

	/**
	 * Makes Arc's split views of the tabs an import added for them, in Arc's order, at most
	 * `MAX_SPLIT_TABS` each; a split whose first pane is on screen (in a profile that had no tab) comes on
	 * screen whole.
	 */
	const joinArcSplits = (owner: Profile, added: ReadonlyArray<{ tab: TabId; item: ArcItem }>) => {
		type Pane = { tab: TabId; share: number | null }
		const splits = new Map<string, { orientation: SplitOrientation; panes: Array<Pane> }>()
		for (const { tab, item } of added) {
			if (item.split === undefined) continue
			const { id, orientation, share } = item.split
			const split = splits.get(id)
			if (split) split.panes.push({ tab, share })
			else splits.set(id, { orientation, panes: [{ tab, share }] })
		}
		for (const { orientation, panes } of splits.values()) {
			const shown = panes.slice(0, MAX_SPLIT_TABS)
			owner.dispatch({
				_tag: "Join",
				split: {
					id: SplitId.make(randomUUID()),
					tabs: shown.map(({ tab }) => tab),
					sizes: splitSizes(shown.map(({ share }) => share)),
					orientation,
				},
			})
		}
		if (splits.size > 0 && owner === current()) showTabs()
	}

	/** An Arc tab as it sleeps here: pinned to Arc's pinned page for it, with that page's title. */
	const pinnedFromArc = (item: ArcItem): SleepingTab => ({
		...item,
		pin: {
			url: item.url,
			title: item.pinnedTitle ?? item.title,
			favicon: item.favicon,
			landed: null,
		},
	})

	/**
	 * Brings over what the user chose from Arc, in this order: a profile for each chosen space that has
	 * none (`spaceHomes`), in its name, emoji and Arc theme; the cookies of each space's Arc profile, into
	 * the profile it goes to, so the tabs open signed in; the extensions, from the Web Store, into each of them; then Arc's
	 * Favorites by Arc profile, and each space's pinned tabs as Pinned and Today tabs as Today of its own
	 * profile, in the background, skipping what each already has; last, Arc's
	 * Archive into each profile's (`archiveHomes`). Each part that fails is a problem the sheet lists;
	 * the rest still comes over.
	 */
	const importFromArc = (selection: ArcSelection) => {
		const scanned = arcImport.progress()
		if (!Predicate.isTagged(scanned, "Ready") || arcImport.importing() || current().private) return
		const library: ArcLibrary = scanned.library
		// Remember the profile on screen when import started, even if it changes meanwhile.
		const target = current()
		const chosen = library.spaces.filter(
			(space) => selection.spaceIds.includes(space.id) && arcSpaceHasTabs(space, selection.favorites),
		)
		const homes = spaceHomes(
			chosen,
			profiles.filter((each) => !each.private),
			target,
		)
		const newSpaces = chosen.filter((space) => homes.get(space.id) === null)
		const made = new Map<string, Profile>()
		const homeOf = (spaceId: string): Profile => homes.get(spaceId) ?? made.get(spaceId) ?? target
		const withCookies = selection.cookies && library.cookies !== null
		const extensionsChosen = library.extensions.filter(({ id }) => selection.extensionIds.includes(id))
		// Arc's extensions come from Default, and its sign-ins from each space's own Arc profile. Sharing
		// Favorites must not add the profiles created for Favorites-only spaces to those destinations.
		const withTabs = chosen.filter((space) => space.pinned.length > 0 || space.today.length > 0)
		const usesTarget =
			withTabs.length === 0 ||
			(selection.favorites &&
				library.favorites.length > 0 &&
				!chosen.some((space) => space.favoriteIds !== undefined))
		const existingHomes = [
			...new Set([
				...(usesTarget ? [target] : []),
				...withTabs.flatMap((space) => homes.get(space.id) ?? []),
			]),
		]
		const total =
			(withCookies ? 1 : 0) +
			existingHomes.reduce(
				(count, owner) =>
					count + extensionsChosen.filter(({ id }) => !owner.session.extensions.has(id)).length,
				0,
			) +
			withTabs.filter((space) => homes.get(space.id) === null).length * extensionsChosen.length +
			1 +
			(selection.archive ? 1 : 0)
		let finished = 0
		const progress = (step: ArcImportStep) =>
			arcImport.setProgress(ArcImport.cases.Importing.make({ step, finished, total }))
		const program = Effect.gen(function* () {
			const problems: Array<string> = []
			if (newSpaces.length > 0) {
				// A new profile wears its space's theme when Arc's file has one, and the next preset when not.
				const sidebar = yield* arc.sidebarFile
				const found = Option.isSome(sidebar)
					? yield* arcThemesIn(sidebar.value).pipe(Effect.orElseSucceed(() => Option.none()))
					: Option.none()
				const wanted = new Set(newSpaces.map((space) => arcThemeId(space.id)))
				const spaceThemes = Option.getOrElse(found, () => []).filter(({ id }) => wanted.has(id))
				// The Private profile's theme is never kept, so its themes are not changed for it.
				const themed = target.private ? [] : spaceThemes
				if (themed.length > 0) {
					addThemes(themed)
				}
				const themedIds = new Set(themed.map(({ id }) => id))
				for (const space of newSpaces) {
					if (tearingDown()) break
					const { owner, ready } = yield* startProfile(() => ({
						id: ProfileId.make(randomUUID()),
						name: space.title,
						themeId: themedIds.has(arcThemeId(space.id))
							? arcThemeId(space.id)
							: nextProfileTheme(profiles.map((each) => each.themeId)),
						icon:
							space.icon === null
								? nextProfileIcon(profiles.map((each) => each.icon))
								: ProfileIcon.cases.Emoji.make({ emoji: space.icon }),
					}))
					// Its extensions host must be up before extensions are installed into it.
					yield* Effect.ignore(ready)
					made.set(space.id, owner)
				}
				saveProfiles()
				publish()
			}
			const homesNow = [
				...new Set([...(usesTarget ? [target] : []), ...withTabs.map((space) => homeOf(space.id))]),
			]
			let cookies = 0
			if (withCookies) {
				progress("Cookies")
				const brought = yield* arc
					.importCookies([
						...(usesTarget ? [{ space: null, setCookie: target.session.setCookie }] : []),
						...withTabs.map((space) => ({
							space,
							setCookie: homeOf(space.id).session.setCookie,
						})),
					])
					.pipe(
						Effect.catchTag("ArcImportProblem", ({ message }) =>
							Effect.succeed({ cookies: 0, problems: [message] }),
						),
					)
				cookies = brought.cookies
				problems.push(...brought.problems)
				finished += 1
			}
			const installed = new Set<string>()
			const failed = new Set<string>()
			for (const owner of homesNow) {
				if (tearingDown()) break
				for (const { id, name } of extensionsChosen) {
					if (tearingDown()) break
					if (owner.session.extensions.has(id)) continue
					progress("Extensions")
					const ok = yield* owner.session.extensions.install(id).pipe(
						Effect.as(true),
						Effect.orElseSucceed(() => false),
					)
					if (ok) installed.add(id)
					else if (!failed.has(id)) {
						failed.add(id)
						problems.push(`${name} couldn't be installed from the Chrome Web Store.`)
					}
					finished += 1
				}
			}
			progress("Tabs")
			// Each profile's URLs, once: a space that goes where the Favorites or another space go
			// skips what they brought too.
			const taken = new Map<Profile, Set<string>>()
			const takenOf = (owner: Profile) => {
				const known = taken.get(owner)
				if (known !== undefined) return known
				const urls = new Set(
					[...tabs.values()].filter((open) => open.profile === owner && !open.shared).map(urlOf),
				)
				taken.set(owner, urls)
				return urls
			}
			const plan = importPlan(
				library,
				selection,
				(spaceId) => takenOf(spaceId === null ? target : homeOf(spaceId)),
				(spaceId) => new Set(archiveStore.of(homeOf(spaceId).id).tabs.map(({ url }) => url)),
			)
			let favorites = 0
			let pinned = 0
			let today = 0
			// The window closing, or a profile deleted, while the cookies and extensions came over leaves
			// nowhere to add its tabs.
			if (!tearingDown()) {
				if (profiles.includes(target)) {
					for (const item of plan.favorites) addSleepingTab(target, "Favorite", pinnedFromArc(item))
					favorites = plan.favorites.length
				}
				// Arc's folders come over as folders, each made when its first tab comes.
				const folders = new Map<string, FolderId>()
				for (const { space, favorites: shared, pinned: items, today: todayItems } of plan.spaces) {
					const owner = homeOf(space.id)
					if (!profiles.includes(owner)) continue
					for (const item of shared) addSleepingTab(owner, "Favorite", pinnedFromArc(item))
					favorites += shared.length
					const added = items.map((item) => {
						const tab = addSleepingTab(owner, "Pinned", pinnedFromArc(item))
						owner.dispatch({
							_tag: "SetPinned",
							tree: placeInPath(owner.pinnedTree, tab, item.folders, folders, () =>
								FolderId.make(randomUUID()),
							),
						})
						return { tab, item }
					})
					// Today's come after the profile's own, in Arc's order.
					const todays = todayItems.map((item) => ({
						tab: addSleepingTab(owner, "Today", item, Infinity),
						item,
					}))
					joinArcSplits(owner, [...added, ...todays])
					pinned += items.length
					today += todayItems.length
				}
			}
			let archived = 0
			if (selection.archive && !tearingDown()) {
				finished += 1
				progress("Archive")
				const { tabs: arcArchived, faviconFor } = yield* arc.readArchive
				const chosenIds = chosen.map(({ id }) => id)
				// Two spaces can go to one profile, and those of no space go to the profile on screen with
				// the first: each profile takes its newest, once each, in one go.
				const byOwner = new Map<Profile, Array<ArcArchived>>()
				for (const [spaceId, entries] of archiveHomes(arcArchived, library.spaces, chosenIds)) {
					const owner = spaceId === null ? target : homeOf(spaceId)
					if (profiles.includes(owner))
						byOwner.set(owner, [...(byOwner.get(owner) ?? []), ...entries])
				}
				for (const [owner, entries] of byOwner)
					archived += yield* archiveStore.bring(
						owner.id,
						latestArchived(entries, ARCHIVE_LIMIT).map((entry) => ({
							...entry,
							favicon: faviconFor(entry.id),
						})),
					)
			}
			arcImport.setProgress(
				ArcImport.cases.Done.make({
					favorites,
					pinned,
					today,
					archived,
					profiles: made.size,
					skipped: plan.skipped,
					cookies,
					extensions: installed.size,
					problems,
				}),
			)
		})
		arcImport.run(program)
	}

	return {
		openArcImport,
		openChromiumImport,
		playIntro,
		importFromChromium,
		importFromArc,
	}
})
