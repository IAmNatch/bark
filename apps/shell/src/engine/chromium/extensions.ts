/**
 * A profile's Chrome extensions on Chromium's pages (`docs/extensions.md`). Chrome's own extension system
 * runs them, and `bark-chromium` reaches it through a hidden `chrome://extensions` page of the profile's
 * (`native/chromium/src/extensions.rs`): it lists them, loads one from its folder, turns one on or off and
 * removes one. Installing from the Chrome Web Store is the shell's: it downloads the package, asks the
 * person, unpacks it into the profile's extensions folder with the store's key in its manifest (so it keeps
 * its store id) and has Chrome load that folder. A toolbar button opens the extension's popup in a page of
 * the profile's that the browser puts over its window (`ExtensionPopup.shown`), told of Bark's tabs
 * (`popup-script.ts`), as Bark's pages are no tabs of Chrome's windows; Bark's own small extension finds
 * the ids Chrome's extensions know those tabs by (`tab-ids.ts`).
 */
import {
	type ExtensionAction,
	type ExtensionBadge,
	ExtensionInstallFailed,
	type ExtensionInstallRequest,
	type ExtensionPopup,
	type ExtensionRuntime,
	type Extensions,
	type HostWindow,
	type Page,
	ScriptFailed,
	type View,
} from "@bark/engine"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { Effect, FileSystem, Layer, Option, Schema, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http"
import { readFileSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { manifestIcon, manifestName } from "@bark/engine/extension-manifest"
import { events, type ExtensionsRequest, type RequestFailed } from "../portable/transport.ts"
import { extensionPopup, POPUP_MAX, POPUP_MIN } from "../extension-popup.ts"
import { extensionIdOf, readCrx, readZip } from "./crx.ts"
import { type PopupTabs, popupScript } from "./popup-script.ts"
import { ask, newToken, TAB_IDS_ID, TAB_IDS_VERSION, tabIdsFiles } from "./tab-ids.ts"

/** What a profile's extensions need of the Chromium engine they run in. */
export interface ChromiumExtensionsHost {
	readonly profile: string
	/** Where the extensions installed in this profile are unpacked, each `<id>/<version>`. */
	readonly folder: string
	/** Another profile's folder whose extensions it loads too, without changing them (the Private profile). */
	readonly borrowed: string | undefined
	/** Store ids it installs as it starts, without asking, when it has not got them. */
	readonly preinstall: ReadonlyArray<string>
	/** Asks `bark-chromium`. */
	// BOUNDARY: its answer, which is decoded here.
	readonly request: (request: ExtensionsRequest) => Effect.Effect<unknown, RequestFailed>
	/** A page of the profile's, out of any window, that runs `script`, if any, before each document's own. */
	readonly createView: (script?: string) => View
	/** Whether to install what the person is shown (`ExtensionHandlers.approveInstall`). */
	readonly approveInstall: (request: ExtensionInstallRequest) => Effect.Effect<boolean>
	/** The Chrome version the Web Store is told, which some extensions need at least. */
	readonly chromeVersion: string
	readonly locale: string
	/**
	 * Native messaging (`runtime.connectNative`): the folder Chrome looks in for the hosts' manifests, and
	 * the other browsers' folders whose manifests it takes, as their apps installed them there, for the
	 * extensions the person installed that they name.
	 */
	readonly nativeHosts: { readonly folder: string; readonly from: ReadonlyArray<string> }
	/** Runs what is started and not waited for (removing one), for as long as the profile's session. */
	readonly runFork: <A, E>(effect: Effect.Effect<A, E>) => unknown
	/**
	 * Has `watch` told when an extension's button changes over a page, or (`page` 0) every page; only in
	 * Bark's build of CEF, whose pages are Chrome's tabs (`tabs.rs`).
	 */
	readonly watchActions: (watch: (extension: string, page: number) => void) => void
}

/** A folder as Chrome lists it (`prettifiedPath`), with the home folder as `~`, made whole again. */
const fullPath = (path: string) =>
	path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value)

/** An extension Chrome has, as `extensions.rs` lists it. */
const Installed = Schema.Struct({
	id: Schema.String,
	name: Schema.String,
	version: Schema.String,
	enabled: Schema.Boolean,
	path: Schema.NullOr(Schema.String),
})
type Installed = typeof Installed.Type
const decodeList = Schema.decodeUnknownEffect(Schema.Array(Installed))
const PermissionsManifest = Schema.Struct({ permissions: Schema.optionalKey(Schema.Array(Schema.Unknown)) })
const decodePermissions = Schema.decodeUnknownOption(PermissionsManifest)
/** A native messaging host's manifest: the extensions it lets start it (`chrome-extension://<id>/`). */
const NativeHost = Schema.Struct({ allowed_origins: Schema.Array(Schema.String) })
const decodeNativeHost = Schema.decodeUnknownOption(Schema.fromJsonString(NativeHost))
const PopupManifest = Schema.Struct({
	action: Schema.optionalKey(Schema.Struct({ default_popup: Schema.optionalKey(Schema.String) })),
	browser_action: Schema.optionalKey(Schema.Struct({ default_popup: Schema.optionalKey(Schema.String) })),
	page_action: Schema.optionalKey(Schema.Struct({ default_popup: Schema.optionalKey(Schema.String) })),
})
const decodePopupManifest = Schema.decodeUnknownOption(PopupManifest)
/**
 * What Chrome did with a click on a toolbar button over a tab of its own (`tabs.rs` in `bark-chromium`):
 * its popup is to show, its side panel is to toggle, or neither as the extension was told. Null, which
 * decodes to nothing, when Chrome cannot run it: stock CEF, whose pages are not its tabs.
 */
const Clicked = Schema.Struct({
	popup: Schema.optionalKey(Schema.String),
	sidePanel: Schema.optionalKey(Schema.Boolean),
})
const decodeClicked = Schema.decodeUnknownOption(Clicked)
/** What a button shows over a tab, as Chrome says (`bark_cef_action_state`); null in stock CEF. */
const ActionState = Schema.Struct({ badge: Schema.String, badgeColor: Schema.String })
const decodeActionState = Schema.decodeUnknownOption(ActionState)

/**
 * `rgba(r,g,b,a)`, as `bark_cef_action_state` gives a colour, as `#rrggbbaa`; any other as it is. A clear
 * one is an extension that set none, which Chrome draws in its own colour: that is the empty string.
 */
export const hexColor = (color: string) => {
	const parts = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(color.replaceAll(" ", ""))
	if (parts === null) return color
	const byte = (value: number) =>
		Math.max(0, Math.min(255, Math.round(value)))
			.toString(16)
			.padStart(2, "0")
	const [, r, g, b, a] = parts
	if (Number(a) === 0) return ""
	return `#${byte(Number(r))}${byte(Number(g))}${byte(Number(b))}${byte(Number(a) * 255)}`
}

/** Whether an extension declares `activeTab`, which Chrome grants it on its button's click. */
export const declaresActiveTab = (manifest: unknown) =>
	Option.getOrUndefined(decodePermissions(manifest))?.permissions?.includes("activeTab") === true

/** The page a toolbar button opens, as its manifest names it; none for one that only hears the click. */
export const popupOf = (manifest: unknown): string | undefined => {
	const decoded = Option.getOrUndefined(decodePopupManifest(manifest))
	const popup =
		decoded?.action?.default_popup ??
		decoded?.browser_action?.default_popup ??
		decoded?.page_action?.default_popup
	return popup === undefined || popup === "" ? undefined : popup.replace(/^\/+/, "")
}

/** Whether the popup was told of Bark's tabs (`popup-script.ts`): its `tabs.query` is not Chrome's own. */
const TOLD = `!String(globalThis.chrome?.tabs?.query).includes("[native code]")`

/** The Web Store's address of a package, for the Chrome version Bark's is. */
const packageUrl = (id: string, chromeVersion: string) =>
	"https://clients2.google.com/service/update2/crx?response=redirect&acceptformat=crx2,crx3" +
	`&prodversion=${chromeVersion}&x=${encodeURIComponent(`id=${id}&uc`)}`

// BOUNDARY: a file of the extension's, or `undefined` when it has none there.
const readText = (path: string) => {
	try {
		return readFileSync(path, "utf8")
	} catch {
		return undefined
	}
}

/** The manifest in an extension's folder, as it wrote it, or `undefined` when there is none to read. */
// BOUNDARY: the manifest as the extension wrote it; its readers decode it.
const manifestIn = (folder: string): unknown => {
	const text = readText(join(folder, "manifest.json"))
	if (text === undefined) return undefined
	try {
		return JSON.parse(text)
	} catch {
		return undefined
	}
}

/** The profile's extensions on Chromium, and what starts them (`ready`). */
export const chromiumExtensions = (host: ChromiumExtensionsHost) => {
	let installed: ReadonlyArray<Installed> = []
	let share: ExtensionRuntime["reconcile"] | undefined
	// Only Bark's own installed folders can be passed to another engine. A borrowed,
	// sideloaded or built-in package may appear in Chrome's list too.
	const managed = ({ id, path, version, enabled }: Installed) => {
		if (!enabled || !path || !/^[a-p]{32}$/.test(id) || !/^\d+(?:\.\d+){0,3}$/.test(version)) return []
		try {
			const expected = join(realpathSync(host.folder), id, version + "_0")
			if (realpathSync(path) !== expected) return []
			const manifest = manifestIn(expected)
			if (
				!isRecord(manifest) ||
				manifest["version"] !== version ||
				typeof manifest["key"] !== "string" ||
				extensionIdOf(Buffer.from(manifest["key"], "base64")) !== id
			)
				return []
			return [{ id, path: expected, version }]
		} catch {
			return []
		}
	}
	const changes = events<void>()
	const popups = events<ExtensionPopup>()
	/** The pages of the profile's tabs, as the browser tells them (`tabAdded`), and the one selected. */
	const tabs = new Set<Page>()
	let selected: Page | undefined
	let open: { readonly extension: string; readonly view: View } | undefined
	/** What each extension's button shows over the selected tab, when it shows anything. */
	let badges: ReadonlyMap<string, ExtensionBadge> = new Map()
	/** The folder Chrome has Bark's own extension from, which it is not listed with (`tab-ids.ts`). */
	let tabIdsPath: string | undefined
	const failed = (id: string) => (cause: unknown) => new ExtensionInstallFailed({ id, cause })
	const files = Layer.merge(NodeServices.layer, FetchHttpClient.layer)

	/** What Chrome has now, which every reader of the list sees from then on. */
	const refresh = (answer: unknown, removed?: string) =>
		decodeList(answer).pipe(
			Effect.flatMap((list) => {
				const before = JSON.stringify(installed)
				const own = list.find((each) => each.id === TAB_IDS_ID)?.path
				tabIdsPath = own === undefined || own === null ? undefined : fullPath(own)
				// Chrome's own extensions (its PDF viewer, say) and Bark's are no extensions of the person's.
				installed = list.flatMap((each) =>
					each.path === null || each.id === TAB_IDS_ID
						? []
						: [{ ...each, path: fullPath(each.path) }],
				)
				if (!removed && JSON.stringify(installed) === before) return Effect.succeed(installed)
				changes.emit()
				const next = installed
				return (share?.(next.flatMap(managed), removed) ?? Effect.void).pipe(Effect.as(next))
			}),
		)
	const list = host.request({ action: "list" }).pipe(Effect.flatMap(refresh))
	const load = (path: string) => host.request({ action: "load", path }).pipe(Effect.flatMap(refresh))

	/** The folder of each extension in `root`, its newest version's: `<id>/<version>`. */
	const foldersIn = (root: string) =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem
			if (!(yield* fs.exists(root))) return []
			const ids = (yield* fs.readDirectory(root)).filter(
				(name) => /^[a-p]{32}$/.test(name) && name !== TAB_IDS_ID,
			)
			return yield* Effect.forEach(ids, (id) =>
				fs.readDirectory(join(root, id)).pipe(
					Effect.map((versions) =>
						versions
							.filter((name) => !name.startsWith("."))
							.toSorted()
							.at(-1),
					),
					Effect.map((version) => (version === undefined ? [] : [join(root, id, version)])),
					Effect.orElseSucceed(() => []),
				),
			).pipe(Effect.map((each) => each.flat()))
		})

	/**
	 * Writes Bark's own extension into the profile's folder and has Chrome load it, if it has not this
	 * version: an older one Chrome still has is replaced (the same key, so the same id) and its files go.
	 */
	const startTabIds = Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const folder = join(host.folder, TAB_IDS_ID, TAB_IDS_VERSION)
		yield* fs.makeDirectory(folder, { recursive: true })
		for (const [name, text] of Object.entries(tabIdsFiles))
			yield* fs.writeFileString(join(folder, name), text)
		if (tabIdsPath !== folder) yield* load(folder)
		yield* discard(TAB_IDS_ID, folder)
	}).pipe(Effect.ignore({ log: "Warn", message: "Bark's extension of tab ids did not load" }))

	/**
	 * Gives Chrome the native messaging hosts the person's apps installed for other browsers, for the
	 * extensions the person installed here: a host's manifest names its program and the extensions allowed
	 * to start it, the same in every browser, and only one naming an installed extension is taken. Each is
	 * taken again as Bark starts and as an extension is installed, so it follows the app's updates; a copy
	 * no installed extension is named in any more goes, and one only Bark has is left alone.
	 */
	const startNativeHosts = Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const { folder, from } = host.nativeHosts
		const origins = new Set(installed.map((each) => `chrome-extension://${each.id}/`))
		yield* fs.makeDirectory(folder, { recursive: true })
		const taken = new Set<string>()
		for (const source of from) {
			if (!(yield* fs.exists(source))) continue
			for (const name of yield* fs.readDirectory(source)) {
				if (!name.endsWith(".json") || taken.has(name)) continue
				const text = yield* fs.readFileString(join(source, name)).pipe(Effect.orElseSucceed(() => ""))
				const allowed = Option.getOrUndefined(decodeNativeHost(text))?.allowed_origins ?? []
				const copy = join(folder, name)
				if (allowed.some((origin) => origins.has(origin))) {
					taken.add(name)
					yield* fs.writeFileString(copy, text).pipe(Effect.ignore)
				} else {
					// A copy of this very manifest, which an extension it named was installed for, goes.
					const held = yield* fs.readFileString(copy).pipe(Effect.orElseSucceed(() => undefined))
					if (held === text) yield* fs.remove(copy).pipe(Effect.ignore)
				}
			}
		}
	}).pipe(
		Effect.provide(files),
		Effect.ignore({ log: "Warn", message: "The native messaging hosts were not copied" }),
	)

	/** Downloads `id` from the store and unpacks it, with its key, into a folder of its own. */
	const unpack = (id: string, ask: boolean) =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem
			const response = yield* HttpClient.get(packageUrl(id, host.chromeVersion)).pipe(
				Effect.flatMap(HttpClientResponse.filterStatusOk),
				Effect.timeout("2 minutes"),
			)
			const bytes = new Uint8Array(yield* response.arrayBuffer)
			const { crx, entries, manifest } = yield* Effect.try(() => {
				const crx = readCrx(bytes)
				const entries = readZip(crx.zip)
				const text = entries.find((entry) => entry.name === "manifest.json")?.data
				// BOUNDARY: the manifest as the store packed it.
				const manifest: unknown =
					text === undefined ? undefined : JSON.parse(new TextDecoder().decode(text))
				return { crx, entries, manifest }
			})
			if (crx.id !== id) return yield* Effect.fail(`The store sent ${crx.id} for ${id}`)
			if (!isRecord(manifest)) return yield* Effect.fail("The package has no manifest")
			const version = manifest["version"]
			if (typeof version !== "string" || !/^\d+(?:\.\d+){0,3}$/.test(version))
				return yield* Effect.fail("Invalid extension version")
			// Startup loads every installed folder. Keep the package in memory until approved.
			const name =
				manifestName(manifest, host.locale, (locale) => {
					const file = entries.find((entry) => entry.name === `_locales/${locale}/messages.json`)
					return file && new TextDecoder().decode(file.data)
				}) ?? id
			if (ask && !(yield* host.approveInstall({ id, name, manifest }))) return undefined
			const folder = join(host.folder, id, `${version}_0`)
			yield* fs.remove(folder, { recursive: true, force: true })
			for (const entry of entries) {
				// Chrome refuses an unpacked folder with its store signatures in it.
				if (entry.name.startsWith("_metadata/") || entry.name === "manifest.json") continue
				const path = join(folder, entry.name)
				yield* fs.makeDirectory(join(path, ".."), { recursive: true })
				yield* fs.writeFile(path, entry.data)
			}
			const keyed = { ...manifest, key: Buffer.from(crx.publicKey).toString("base64") }
			yield* fs.makeDirectory(folder, { recursive: true })
			yield* fs.writeFileString(join(folder, "manifest.json"), JSON.stringify(keyed, null, 2))
			return { folder, name }
		})

	/** Removes every folder of `id`'s but `keep`, and its own folder when nothing is left in it. */
	const discard = (id: string, keep?: string) =>
		Effect.gen(function* () {
			const fs = yield* FileSystem.FileSystem
			const root = join(host.folder, id)
			if (!(yield* fs.exists(root))) return
			for (const version of yield* fs.readDirectory(root))
				if (join(root, version) !== keep)
					yield* fs.remove(join(root, version), { recursive: true, force: true })
			if ((yield* fs.readDirectory(root)).length === 0) yield* fs.remove(root, { recursive: true })
		}).pipe(Effect.ignore({ log: "Warn", message: "An extension's files were left behind" }))

	const install = (id: string, options?: { readonly ask: boolean }) =>
		Effect.gen(function* () {
			if (installed.some((each) => each.id === id)) return true
			const approved = yield* unpack(id, options?.ask === true).pipe(Effect.mapError(failed(id)))
			if (!approved) return false
			const { folder, name } = approved
			yield* startTabIds
			const now = yield* load(folder).pipe(
				Effect.mapError(failed(id)),
				Effect.tapError(() => discard(id)),
			)
			if (!now.some((each) => each.id === id))
				return yield* failed(id)(`Chrome loaded ${name} under another id`)
			yield* discard(id, folder)
			yield* startNativeHosts
			return true
		}).pipe(Effect.provide(files), Effect.withSpan("ChromiumExtensions.install", { attributes: { id } }))

	/** Hands a page a fresh token (`tab-ids.ts`) and gives it back; a page that cannot run it still has one. */
	const tokenOf = (page: Page) => {
		const token = newToken()
		return page.run(ask(token)).pipe(Effect.ignore, Effect.as(token))
	}

	const closePopup = () => {
		const shown = open
		open = undefined
		if (shown !== undefined && !shown.view.page.isDestroyed()) shown.view.page.close()
	}

	/**
	 * Shows `extension`'s popup at `url`, hanging from the button `action` was clicked at. `script`, when
	 * given, runs before the popup's own (`popup-script.ts`).
	 */
	const showPopup = (extension: string, url: string, action: ExtensionAction, script?: string) =>
		Effect.gen(function* () {
			const view = host.createView(script)
			// Laid out as wide as it may be and as short, then measured as it asks: its height is its content's.
			view.setBounds({ x: 0, y: 0, width: POPUP_MAX.width, height: POPUP_MIN })
			open = { extension, view }
			yield* view.page.loadAndWait(url)
			// A new page's scripts go in as its first document loads, and may miss it: the popup then loads
			// again, with them in.
			const told =
				script === undefined
					? true
					: yield* view.page.run(TOLD).pipe(Effect.orElseSucceed(() => true))
			if (told === false) yield* view.page.loadAndWait(url)
			const popup = yield* extensionPopup(view, action, () => {
				if (open?.view === view) closePopup()
				else if (!view.page.isDestroyed()) view.page.close()
			})
			if (!view.page.isDestroyed()) popups.emit(popup)
		})

	/** Asks Chrome to run the click over the selected tab, as its toolbar does; nothing when it cannot. */
	const runInChrome = (extension: string) =>
		selected === undefined
			? Effect.succeed(Option.none<typeof Clicked.Type>())
			: host
					.request({ action: "run", extension, page: selected.id })
					.pipe(Effect.map(decodeClicked), Effect.orElseSucceed(Option.none<typeof Clicked.Type>))

	/** Asks Chrome what each extension's button shows over the selected tab, and says so if it changed. */
	const readBadges = (only?: string) =>
		Effect.gen(function* () {
			const page = selected
			if (page === undefined) return
			const ids =
				only === undefined ? installed.filter((each) => each.enabled).map((each) => each.id) : [only]
			const next = new Map(only === undefined ? [] : badges)
			for (const id of ids) {
				const state = Option.getOrUndefined(
					decodeActionState(
						yield* host
							.request({ action: "state", extension: id, page: page.id })
							.pipe(Effect.orElseSucceed(() => null)),
					),
				)
				next.delete(id)
				if (state !== undefined && state.badge !== "")
					next.set(id, { text: state.badge, color: hexColor(state.badgeColor) })
			}
			if (page !== selected) return
			const same =
				next.size === badges.size &&
				[...next].every(([id, badge]) => {
					const was = badges.get(id)
					return was?.text === badge.text && was.color === badge.color
				})
			badges = next
			if (!same) changes.emit()
		})

	host.watchActions((extension, page) => {
		if (selected !== undefined && (page === 0 || page === selected.id))
			host.runFork(readBadges(extension))
	})

	const activate = (_ui: Page, action: ExtensionAction) =>
		Effect.gen(function* () {
			// The button's own menu is Chrome's toolbar's, which Bark's pages are outside of.
			if (action.menu) return
			const extension = installed.find((each) => each.id === action.id)
			if (extension === undefined || extension.path === null)
				return yield* new ScriptFailed({ cause: `No extension ${action.id}` })
			if (open?.extension === extension.id) return closePopup()
			closePopup()
			// With Bark's build of Chromium the tab is Chrome's own, and Chrome runs the click: the extension
			// is given the tab (`activeTab`), and told of the click (`action.onClicked`) or its popup shows.
			const clicked = yield* runInChrome(extension.id)
			if (Option.isSome(clicked)) {
				const { popup, sidePanel } = clicked.value
				if (sidePanel === true)
					return yield* new ScriptFailed({
						cause: `${extension.name} opens a side panel, which Bark has not got`,
					})
				if (popup !== undefined) yield* showPopup(extension.id, popup, action)
				return
			}
			// Stock CEF: the tab is no tab of Chrome's, and the popup is told Bark's tabs itself.
			const manifest = manifestIn(extension.path)
			const popup = popupOf(manifest)
			// Chrome sends `action.onClicked` from its toolbar, which Bark's pages are outside of.
			if (popup === undefined)
				return yield* new ScriptFailed({
					cause: `${extension.name} has no popup, and its button's click (action.onClicked) cannot reach it from Bark`,
				})
			const pages = [...tabs].filter((page) => !page.isDestroyed())
			const tokens = yield* Effect.forEach(pages, tokenOf, { concurrency: "unbounded" })
			const known: PopupTabs = {
				resolver: TAB_IDS_ID,
				active: selected === undefined ? undefined : tokens[pages.indexOf(selected)],
				all: tokens,
				...(selected !== undefined &&
					declaresActiveTab(manifest) && { url: selected.url(), title: selected.title() }),
			}
			yield* showPopup(
				extension.id,
				`chrome-extension://${extension.id}/${popup}`,
				action,
				popupScript(known),
			)
		}).pipe(Effect.withSpan("ChromiumExtensions.activate", { attributes: { id: action.id } }))

	const iconCache = new Map<string, Uint8Array | null>()
	const extensions: Extensions = {
		popupDocument: Option.some((id: string) =>
			Effect.gen(function* () {
				const path = installed.find((each) => each.id === id && each.enabled)?.path
				const popup = path && popupOf(manifestIn(path))
				if (!popup) return yield* new ScriptFailed({ cause: "Missing extension popup" })
				const page = yield* Effect.acquireRelease(
					Effect.sync(() => host.createView().page),
					(page) => Effect.sync(page.close),
				)
				yield* page.loadAndWait(`chrome-extension://${id}/${popup}`)
				return page
			}),
		),
		sharePackages: (receive) => {
			share = receive
		},
		provider: (provider) => {
			if (provider !== "1password") return undefined
			const id = "aeblfdkhhhdcdjpifhhbdiojplfjncoa"
			return {
				id,
				setupPage: `chrome-extension://${id}/app/app.html#/page/welcome`,
				helpUrl: "https://support.1password.com/additional-browsers/",
			}
		},
		activate,
		list: () => installed.filter((each) => each.enabled),
		badge: (id) => badges.get(id),
		has: (id) => installed.some((each) => each.id === id),
		icon: (id, size) => {
			const key = `${id}:${size}`
			const cached = iconCache.get(key)
			if (cached !== undefined) return cached ?? undefined
			const path = installed.find((each) => each.id === id)?.path
			const file = path === undefined || path === null ? null : manifestIcon(manifestIn(path), size)
			let icon: Uint8Array | null = null
			if (path !== undefined && path !== null && file !== null && file.endsWith(".png"))
				try {
					icon = new Uint8Array(readFileSync(join(path, file)))
				} catch {
					icon = null
				}
			iconCache.set(key, icon)
			return icon ?? undefined
		},
		install,
		uninstall: (id) => {
			const removing = host.request({ action: "remove", extension: id }).pipe(
				Effect.andThen(host.request({ action: "list" })),
				Effect.flatMap((answer) => refresh(answer, id)),
				Effect.andThen(discard(id)),
				Effect.andThen(startNativeHosts),
				Effect.provide(files),
				Effect.ignore({ log: "Warn", message: "Removing an extension failed" }),
			)
			host.runFork(removing)
		},
		changes: changes.stream,
		tabAdded: (page: Page, _window: HostWindow) => {
			tabs.add(page)
		},
		tabSelected: (page) => {
			selected = page
			host.runFork(readBadges())
		},
		tabRemoved: (page) => {
			tabs.delete(page)
			if (selected === page) selected = undefined
		},
		// Chrome's `contextMenus` items are its own menu's, which Bark's pages do not show.
		menuItems: () => [],
		popups: popups.stream,
		// Chrome's side panel is a part of its window that Bark's pages are outside of.
		sidePanels: Stream.empty,
		logs: () => [],
	}

	/**
	 * Starts the profile's extensions: those Chrome already has, those in its folder it lost, the lender's,
	 * and those it starts with. Without any, Chrome is not asked, and no hidden page is made for it.
	 */
	const ready = Effect.gen(function* () {
		const own = yield* foldersIn(host.folder)
		const borrowed = host.borrowed === undefined ? [] : yield* foldersIn(host.borrowed)
		if (own.length === 0 && borrowed.length === 0 && host.preinstall.length === 0) return
		const known = yield* list
		yield* startTabIds
		const loaded = new Set(known.flatMap((each) => (each.path === null ? [] : [each.path])))
		for (const folder of [...own, ...borrowed])
			if (!loaded.has(folder))
				yield* load(folder).pipe(Effect.ignore({ log: "Warn", message: `Loading ${folder} failed` }))
		yield* startNativeHosts
		for (const id of host.preinstall)
			yield* install(id).pipe(Effect.ignore({ log: "Warn", message: `Installing ${id} failed` }))
	}).pipe(
		Effect.provide(files),
		Effect.ignore({ log: "Warn", message: "The profile's extensions did not start" }),
		Effect.withSpan("ChromiumExtensions.ready"),
	)

	return { extensions, ready }
}
