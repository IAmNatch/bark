/** A session lives only as long as its demo window. All locations resolve to local documents. */
import { makeBrowserStore } from "@bark/browser-state"
import { toggledCollapsed, withoutClosed } from "@bark/browser-state/groups"
import {
	folderNode,
	insertNode,
	mapFolder,
	moveNode,
	parentOf,
	removeNode,
	tabNode,
	type PinnedTree,
} from "@bark/browser-state/pinned"
import {
	FolderId,
	MenuId,
	GroupId,
	ProfileId,
	TabId,
	ThemeId,
	TOAST_MS,
	type BrowserState,
	type ShellCommand,
	type ScreenshotResult,
	type Tab,
	type Profile,
	type PinnedFolder,
} from "@bark/protocol"
import { makeFloatingSidebar } from "@bark/shell/floating-sidebar"
import type { sidebarDisplay } from "./sidebar.ts"
import { activeBrowserStates, emptyBrowser, emptyProfile as personal, ShellBridge } from "@bark/ui/rune/Web"
import { Effect, FiberHandle, PubSub, Stream } from "effect"
import { siteControls } from "./site-controls.ts"
import { favicon } from "./icons.ts"

export const sites = {
	mail: "Mail",
	calendar: "Calendar",
	figma: "Figma",
	sheets: "Sheets",
	journal: "Journal",
	roadmap: "Roadmap",
	pulls: "Pull requests",
	flights: "Flights to Lisbon",
	rooms: "Rooms near Alfama",
	weather: "Weather in April",
	notes: "Lisbon in April",
}
export type Site = keyof typeof sites
export const address = (site: Site) => `https://${site}.example`
const siteKeys = Object.keys(sites) as Site[]
export const siteOf = (input: string) => {
	const key = input
		.trim()
		.toLowerCase()
		.replace(/^https?:\/\//, "")
		.replace(/\/$/, "")
	return siteKeys.find(
		(site) => key === site || key === site + ".example" || key === sites[site].toLowerCase(),
	)
}

type Page = Pick<Tab, "url" | "title">
const locationOf = (input: string): Page => {
	const site = siteOf(input)
	return site
		? { url: address(site), title: sites[site] }
		: { url: "https://search.example/", title: input }
}

const tab = (id: TabId, page: Page, zone: Tab["zone"]): Tab => ({
	id,
	...page,
	zone,
	folder: null,
	favicon: null,
	tint: null,
	color: null,
	loading: false,
	canGoBack: false,
	canGoForward: false,
	audible: false,
	muted: false,
	problem: null,
	waking: false,
	asleep: false,
	snapshot: null,
	certificateError: false,
	name: null,
	pin: null,
	away: false,
})

const work = FolderId.make("work")
const trip = GroupId.make("trip")
const studio: Profile = {
	...personal,
	id: ProfileId.make("studio"),
	name: "Studio",
	icon: { _tag: "Glyph", name: "briefcase" },
	themeId: ThemeId.make("sky"),
}

function space(profile: Profile) {
	const store = makeBrowserStore(() => {})
	const pages = new Map<TabId, Tab>()
	const history = new Map<TabId, { entries: Page[]; index: number }>()
	const insert = (id: TabId, page: Page, zone: Tab["zone"]) => {
		pages.set(id, tab(id, page, zone))
		history.set(id, { entries: [page], index: 0 })
		store.dispatch({ _tag: "Insert", id, zone, index: Infinity })
	}
	const seed = (key: Site, zone: Tab["zone"]) => {
		const id = TabId.make(profile === personal ? key : "studio-" + key)
		insert(id, locationOf(key), zone)
		return id
	}
	for (const key of ["mail", "calendar", "figma", "sheets"] as const) seed(key, "Favorite")
	if (profile === personal) {
		const journal = seed("journal", "Pinned")
		const children = [seed("roadmap", "Pinned"), seed("pulls", "Pinned")].map(tabNode)
		store.dispatch({ _tag: "SetPinned", tree: [tabNode(journal), folderNode(work, "Work", children)] })
		seed("flights", "Today")
		seed("rooms", "Today")
		seed("weather", "Today")
		store.dispatch({ _tag: "Select", id: seed("notes", "Today") })
	} else {
		store.dispatch({ _tag: "Select", id: seed("roadmap", "Today") })
		seed("pulls", "Today")
		seed("journal", "Today")
	}
	return {
		store,
		pages,
		history,
		controls: siteControls(),
		insert,
		themeId: profile.themeId,
		pinnedCollapsed: false,
		snapshot(dark: boolean): Profile {
			const { order, pinnedTree, activeTabId } = store.state
			return {
				...profile,
				themeId: this.themeId,
				pinnedCollapsed: this.pinnedCollapsed,
				activeTabId,
				tabs: order.map(({ id, zone }) => {
					const page = pages.get(id)
					if (!page) throw new Error(`Missing demo page for ${id}`)
					return {
						...page,
						favicon: favicon(siteOf(page.url), dark),
						zone,
						folder: parentOf(pinnedTree, id) ?? null,
					}
				}),
			}
		},
	}
}

function folders(tree: PinnedTree, profile: ProfileId, parent: FolderId | null = null): PinnedFolder[] {
	return tree.flatMap((node, at) =>
		node._tag === "Tab"
			? []
			: [
					{ id: node.id, name: node.name, collapsed: node.collapsed, profile, parent, at },
					...folders(node.children, profile, node.id),
				],
	)
}

export type DemoEvent =
	| { type: "zap" }
	| { type: "capture"; report: (result: ScreenshotResult) => void }
	| { type: "clear"; url: string }
	| { type: "share"; tab: Tab }
	| { type: "notice"; text: string }
	| { type: "reload" }
	| { type: "finding"; id: TabId }

export const makeDemo = (
	event: (e: DemoEvent) => void,
	writeText: (url: string) => Effect.Effect<void, unknown>,
	size = () => ({ width: 1120, height: 700 }),
	dark = () => false,
	display?: ReturnType<typeof sidebarDisplay>,
) =>
	Effect.gen(function* () {
		const queue = yield* PubSub.unbounded<BrowserState>({ replay: 1 })
		const home = space(personal)
		const spaces = new Map([
			[personal.id, home],
			[studio.id, space(studio)],
		])
		let current = home
		const driving = ["flights", "rooms", "weather"].map((id) => TabId.make(id))
		let groups: BrowserState["groups"] = [
			{ id: trip, name: "Lisbon research", color: "Purple", collapsed: false, tabs: driving },
		]
		let connected = true
		let serial = 0
		let captureId = 0
		let toast: BrowserState["toast"] = null
		const copying = yield* FiberHandle.makeRuntime<never, never, void>()
		let overlay: BrowserState["overlay"] = null
		let sidebarVisible = true
		let sidebarWidth = emptyBrowser.sidebarWidth
		let menu: BrowserState["menu"] = null
		let menuTab: TabId | null = null
		const compact = () => size().width <= 640
		const width = () => (compact() ? size().width : sidebarWidth)
		const floating = makeFloatingSidebar({
			window: { contentSize: size, setFloatingSidebar: display?.setFloatingSidebar ?? (() => {}) },
			desktop: {
				floatsSidebar: true,
				prefersReducedMotion: display?.prefersReducedMotion ?? (() => false),
				...(display && { animateFloatingSidebar: display.animateFloatingSidebar }),
			},
			sidebarWidth: width,
			docked: () => sidebarVisible,
			pageFullScreen: () => false,
			closing: () => false,
			whole: () => [],
			publish: () => publish(),
		})
		yield* Effect.addFinalizer(() => Effect.sync(floating.close))
		const publish = () => {
			if (sidebarVisible && floating.floating()) floating.dock()
			if (overlay || menu) toast = null
			const isDark = dark()
			const active = current.snapshot(isDark)
			const profiles = Array.from(spaces.values(), (s) => (s === current ? active : s.snapshot(isDark)))
			const page = active.tabs.find((tab) => tab.id === active.activeTabId)
			const controlled = driving.filter((id) => home.pages.has(id))
			PubSub.publishUnsafe(queue, {
				...emptyBrowser,
				site: page ? current.controls.read(page, isDark) : null,
				unsupported: ["DevTools", "Extensions", "WebNotifications", "BoostJavaScript"],
				toast,
				menu,
				sidebarWidth: width(),
				sidebarFloating: floating.floating(),
				windowButtons: "FullScreen",
				appearance: isDark ? "Dark" : "Light",
				addressBar: sidebarVisible ? "Sidebar" : "TopBar",
				searchSuggestions: "Off",
				profiles,
				sidebarVisible,
				overlay,
				activeProfileId: active.id,
				themeId: active.themeId,
				tabs: active.tabs,
				activeTabId: active.activeTabId,
				folders: folders(current.store.state.pinnedTree, active.id),
				groups: active.id === personal.id ? groups : [],
				agent: { enabled: true, clients: connected ? 1 : 0, driving: connected ? controlled : [] },
			})
		}
		// A newer copy replaces both the pending result and its dismissal timer.
		const copyUrl = (url: string) =>
			copying(
				Effect.gen(function* () {
					const copied = yield* Effect.isSuccess(writeText(url))
					if (!copied) {
						toast = null
						publish()
						event({ type: "notice", text: "Couldn’t copy the link." })
						return
					}
					if (overlay || menu) return
					toast = { kind: "CopiedUrl", id: ++serial }
					publish()
					yield* Effect.sleep(TOAST_MS)
					toast = null
					publish()
				}),
			)
		const unavailable = () =>
			event({ type: "notice", text: "This action is available in the desktop app." })
		const sendNow = (cmd: ShellCommand) => {
			const { store, pages, history } = current
			const { activeTabId, order, pinnedTree } = store.state
			const active = activeTabId && pages.get(activeTabId)
			const close = (id: TabId) => {
				store.dispatch({ _tag: "Close", id, keep: false })
				pages.delete(id)
				history.delete(id)
				groups = withoutClosed(groups, id)
			}
			const open = (page: Page) => {
				const id = TabId.make("demo-" + ++serial)
				current.insert(id, page, "Today")
				store.dispatch({ _tag: "Select", id })
			}
			const navigate = (id: TabId, step: number, page?: Page) => {
				const trail = history.get(id)
				const previous = pages.get(id)
				if (!trail || !previous) return
				if (page) trail.entries.splice(trail.index + 1, Infinity, page)
				const next = trail.entries[trail.index + step]
				if (!next) return
				trail.index += step
				pages.set(id, {
					...previous,
					...next,
					canGoBack: trail.index > 0,
					canGoForward: trail.index < trail.entries.length - 1,
				})
			}
			switch (cmd._tag) {
				case "SelectTab":
					current = Array.from(spaces.values()).find((s) => s.pages.has(cmd.id)) ?? current
					current.store.dispatch({ _tag: "Select", id: cmd.id })
					if (compact()) sidebarVisible = false
					overlay = null
					break
				case "SelectProfile":
					current = spaces.get(cmd.id) ?? current
					break
				case "SelectTheme":
					current.themeId = cmd.id
					break
				case "OpenSiteControls":
					overlay =
						!active || overlay?._tag === "SiteControls"
							? null
							: { _tag: "SiteControls", anchor: cmd.anchor }
					break
				case "SetSitePermission":
				case "ToggleSiteMuted":
				case "ToggleSiteBlocking":
				case "ToggleSiteDarkMode":
				case "ZoomSite":
				case "CreateBoost":
				case "ChangeBoost":
				case "DeleteBoost":
				case "ZapElements": {
					if (!active) return
					const site = current.controls.read(active, dark())
					current.controls.change(site, cmd, dark())
					if (cmd._tag === "ZapElements") {
						overlay = null
						event({ type: "zap" })
					}
					break
				}
				case "ShareSite":
					overlay = null
					if (active) event({ type: "share", tab: active })
					break
				case "CaptureSite": {
					const panel = overlay
					if (panel?._tag !== "SiteControls" || !active) return
					const id = ++captureId
					return event({
						type: "capture",
						report: (result) => {
							if (captureId !== id || overlay !== panel) return
							overlay = { ...panel, screenshot: { id, result } }
							publish()
						},
					})
				}
				case "ShowSiteMenu": {
					if (!active) return
					const site = current.controls.read(active, dark())
					menuTab = null
					const action = (id: number, label: string, enabled = true) => ({
						_tag: "Action" as const,
						id,
						label,
						enabled,
						checked: null,
					})
					menu = {
						id: MenuId.make(++serial),
						label: "More Site Controls",
						x: cmd.x,
						y: cmd.y,
						viewport: size(),
						items: [
							action(0, "Clear Cookies and Site Data"),
							action(
								1,
								"Reset Permissions for This Site",
								Object.values(site.permissions).some((setting) => setting !== "Ask"),
							),
							{ _tag: "Separator" },
							action(2, "Actual Size", site.zoom !== 100),
							action(3, "Reload Without Cache"),
						],
					}
					break
				}
				case "OpenPalette":
					overlay = { _tag: "Palette", mode: cmd.mode }
					break
				case "ShowNewMenu":
					overlay = overlay?._tag === "NewMenu" ? null : { _tag: "NewMenu", anchor: cmd.anchor }
					break
				case "CloseOverlay":
					overlay = null
					break
				case "OpenTab":
					open(locationOf(cmd.input))
					if (compact()) sidebarVisible = false
					overlay = null
					break
				case "NavigateTab":
					navigate(cmd.id, 1, locationOf(cmd.input))
					if (compact()) sidebarVisible = false
					overlay = null
					break
				case "CloseTab":
				case "RemoveTab":
					close(cmd.id)
					break
				case "ToggleFolderCollapsed":
					store.dispatch({
						_tag: "SetPinned",
						tree: mapFolder(pinnedTree, cmd.id, (f) => ({ ...f, collapsed: !f.collapsed })),
					})
					break
				case "ToggleGroupCollapsed":
					groups = toggledCollapsed(groups, cmd.id)
					break
				case "CloseGroup":
					for (const id of groups.find((g) => g.id === cmd.id)?.tabs ?? []) close(id)
					break
				case "TogglePinnedCollapsed":
					current.pinnedCollapsed = !current.pinnedCollapsed
					break
				case "StopAgents":
					connected = false
					break
				case "ShowTabMenu": {
					const tab = order.find((t) => t.id === cmd.id)
					if (!tab) return
					menuTab = tab.id
					const labels = [
						tab.zone === "Pinned" ? "Unpin Tab" : "Pin Tab",
						tab.zone === "Favorite" ? "Remove from Favorites" : "Add to Favorites",
						"Close Tab",
					]
					menu = {
						id: MenuId.make(++serial),
						label: "Tab",
						x: cmd.x,
						y: cmd.y,
						viewport: size(),
						items: labels.map((label, id) => ({
							_tag: "Action",
							id,
							label,
							enabled: true,
							checked: null,
						})),
					}
					break
				}
				case "ChooseMenuItem": {
					if (menu?.id !== cmd.menu) return
					if (!menuTab) {
						if (!active) return
						menu = null
						overlay = null
						const site = current.controls.read(active, dark())
						if (cmd.item === 0) event({ type: "clear", url: active.url })
						if (cmd.item === 1) current.controls.resetPermissions(site)
						if (cmd.item === 2)
							current.controls.change(site, { _tag: "ZoomSite", direction: "Reset" }, dark())
						if (cmd.item === 3) event({ type: "reload" })
						break
					}
					const id = menuTab
					menu = null
					if (cmd.item === 2) close(id)
					else {
						const target = cmd.item === 0 ? "Pinned" : "Favorite"
						const zone = order.find((t) => t.id === id)?.zone === target ? "Today" : target
						store.dispatch({ _tag: "Move", ids: [id], zone, index: Infinity })
						groups = withoutClosed(groups, id)
					}
					break
				}
				case "DismissMenu":
					menu = null
					break
				case "ShowFloatingSidebar":
					display?.finish()
					return floating.show()
				case "HideFloatingSidebar":
					return floating.hide()
				case "ResizeSidebar":
					sidebarWidth = cmd.width
					sidebarVisible = true
					break
				case "HideSidebarByDrag":
					sidebarVisible = false
					break
				case "MoveTab":
				case "MovePinnedTab": {
					const ids = cmd.picks ?? [cmd.id]
					if (cmd._tag === "MoveTab")
						store.dispatch({ _tag: "Move", ids, zone: cmd.zone, index: cmd.index })
					else {
						let tree = ids.reduce((tree, id) => removeNode(tree, id).tree, pinnedTree)
						ids.forEach((id, i) => {
							tree = insertNode(tree, cmd.folder, cmd.index + i, tabNode(id))
						})
						store.dispatch({ _tag: "SetPinned", tree, pin: ids })
					}
					if (cmd._tag === "MovePinnedTab" || cmd.zone !== "Today")
						for (const id of ids) groups = withoutClosed(groups, id)
					break
				}
				case "MoveFolder":
					store.dispatch({
						_tag: "SetPinned",
						tree: moveNode(pinnedTree, cmd.id, cmd.parent, cmd.index),
					})
					break
				case "RunAction": {
					if (cmd.id !== "CopyUrl" || overlay?._tag !== "SiteControls") overlay = null
					switch (cmd.id) {
						case "NewTab":
						case "OpenLocation":
							overlay = { _tag: "Palette", mode: cmd.id === "NewTab" ? "NewTab" : "CurrentTab" }
							break
						case "ClearToday":
							for (const row of order) if (row.zone === "Today") close(row.id)
							break
						case "CloseTab":
							if (active) close(active.id)
							break
						case "DuplicateTab":
							if (active) open({ title: active.title, url: active.url })
							break
						case "ToggleSidebar":
							sidebarVisible = !sidebarVisible
							break
						case "GoBack":
						case "GoForward":
							if (active) navigate(active.id, cmd.id === "GoBack" ? -1 : 1)
							break
						case "Reload":
							event({ type: "reload" })
							break
						case "CopyUrl":
							if (active?.url) copyUrl(active.url)
							break
						case "TogglePin":
						case "ToggleFavorite": {
							if (!active) break
							const target = cmd.id === "TogglePin" ? "Pinned" : "Favorite"
							const zone =
								order.find((row) => row.id === active.id)?.zone === target ? "Today" : target
							store.dispatch({ _tag: "Move", ids: [active.id], zone, index: Infinity })
							groups = withoutClosed(groups, active.id)
							break
						}
						case "EditTheme":
							event({ type: "notice", text: "Choose a theme below the window." })
							break
						default:
							unavailable()
					}
					break
				}
				case "OpenDownloads":
				case "EditProfile":
				case "EditTabName":
				case "EditFolderName":
				case "ShowFolderMenu":
					return unavailable()
				default:
					return
			}
			publish()
		}
		publish()
		// One scoped task per session. A closed tab or a stopped agent produces no more findings.
		yield* Effect.forkScoped(
			Effect.gen(function* () {
				for (const id of driving) {
					yield* Effect.sleep("5 seconds")
					if (!connected) return
					if (home.pages.has(id)) event({ type: "finding", id })
				}
			}),
		)
		const states = Stream.fromPubSub(queue)
		const bridge = ShellBridge.of({
			states,
			statesWhen: (active) => activeBrowserStates(states, active),
			histories: Stream.empty,
			paletteMemories: Stream.empty,
			suggestedSearches: Stream.empty,
			visitPages: Stream.empty,
			sync: () => {},
			sendNow,
			send: (cmd) => Effect.sync(() => sendNow(cmd)),
		})
		return {
			...bridge,
			refresh: () => {
				floating.resized()
				publish()
			},
		}
	})
