/**
 * What an extension's toolbar popup is told of Bark's tabs. Bark's Chromium pages are Alloy-style CEF
 * browsers (on macOS a browser in a view of the app's own always is), which Chrome's extension system
 * gives tab ids (`tabs.get`, `sender.tab`) but no window: `tabs.query` never finds them, and the popup,
 * itself one of those pages, has no "current window" with the tab it was opened over. This runs in the
 * popup before its own scripts and answers `tabs.query`, `windows.getCurrent` and `windows.getLastFocused`
 * from Bark's tabs: the one the popup was opened over is the active tab of the current window.
 *
 * The tabs come as tokens (`tab-ids.ts`), which Bark's own extension, asked here, turns into the ids
 * Chrome knows them by: Bark never takes a tab's id from its page.
 *
 * Chrome grants an extension that declares `activeTab` the tab its button was clicked on, and its popup
 * then reads that tab's address and title. Bark's button is not Chrome's and grants nothing, so such a
 * popup is told the active tab's address and title here, as the grant would have shown it; one that does
 * not declare it is told neither, as in Chrome. What else the grant allows (scripting the tab without host
 * permissions) it is still refused.
 */

/** Bark's tabs of the profile, as tokens Bark's own extension knows them by, and the one the popup is over. */
export interface PopupTabs {
	/** Bark's own extension (`TAB_IDS_ID`), which turns tokens into tab ids. */
	readonly resolver: string
	readonly active: string | undefined
	readonly all: ReadonlyArray<string>
	/** The active tab's address and title, as `activeTab` shows them, for an extension that declares it. */
	readonly url?: string
	readonly title?: string
}

/** What of Chrome's tab a popup reads. */
interface Tab {
	readonly id?: number
	readonly url?: string
	readonly title?: string
	readonly status?: string
	readonly active?: boolean
}
/** What `tabs.query` filters by, of what this answers. */
interface QueryInfo {
	readonly active?: boolean
	readonly highlighted?: boolean
	readonly url?: string | ReadonlyArray<string>
	readonly status?: string
}
/** What `windows.getCurrent` is asked, of what this answers. */
interface WindowOptions {
	readonly populate?: boolean
}
/** A Chrome API answers by its callback if given one, and otherwise by its promise. */
type Callback<A> = ((value: A) => void) | undefined
type Answer<A> = Promise<A> | undefined
/** What Bark's own extension is asked: which tab each token came from (`tab-ids.ts`). */
interface ResolveRequest {
	readonly bark: "resolve"
	readonly tokens: ReadonlyArray<string>
}
/** The part of the popup's `chrome` this reads and replaces. */
interface ChromeApi {
	readonly runtime?: {
		readonly lastError?: unknown
		readonly sendMessage: (
			extension: string,
			message: ResolveRequest,
			// BOUNDARY: another extension's answer, which `ids` checks token by token.
			callback: (answer: unknown) => void,
		) => void
	}
	readonly tabs?: {
		readonly get: (id: number, callback: (tab: Tab | undefined) => void) => void
		query?: (info: QueryInfo, callback?: Callback<ReadonlyArray<Tab>>) => Answer<ReadonlyArray<Tab>>
	}
	readonly windows?: Record<
		"getCurrent" | "getLastFocused",
		(options?: WindowOptions | Callback<object>, callback?: Callback<object>) => Answer<object>
	>
}

/**
 * Installed in the popup's page, as its source (so it names nothing outside itself); `tabs` is spliced in
 * as JSON. The current window it answers with is `-1`, the window `tabs.get` puts every Bark tab in.
 */
function install(tabs: PopupTabs) {
	// SAFETY: the popup is an extension page, whose `chrome` has these members as `ChromeApi` types them.
	const chrome = (globalThis as { chrome?: ChromeApi }).chrome
	const api = chrome?.tabs
	if (api === undefined) return
	const get = (id: number) =>
		new Promise<Tab | undefined>((resolve) =>
			api.get(id, (tab) => {
				// A tab that closed meanwhile is left out, and its error read so Chrome does not log it.
				void chrome?.runtime?.lastError
				resolve(tab)
			}),
		)
	// The tab each token came from, as Bark's own extension heard it; asked once, when first needed.
	let resolved: Promise<Record<string, number>> | undefined
	const ids = () => {
		resolved ??= new Promise((resolve) => {
			const runtime = chrome?.runtime
			if (runtime === undefined) return resolve({})
			runtime.sendMessage(tabs.resolver, { bark: "resolve", tokens: tabs.all }, (answer) => {
				void runtime.lastError
				const known: Record<string, number> = {}
				if (typeof answer === "object" && answer !== null)
					for (const [token, id] of Object.entries(answer))
						if (typeof id === "number" && tabs.all.includes(token)) known[token] = id
				resolve(known)
			})
		})
		return resolved
	}
	const pattern = (glob: string) =>
		new RegExp(
			"^" +
				glob
					.split("*")
					.map((part) => part.replace(/[.+?^${}()|[\]\\/]/g, "\\$&"))
					.join(".*") +
				"$",
		)
	const query = async (info: QueryInfo = {}) => {
		const onlyActive = info.active === true || info.highlighted === true
		const known = await ids()
		const active = tabs.active === undefined ? undefined : known[tabs.active]
		const wanted = onlyActive
			? active === undefined
				? []
				: [active]
			: [
					...new Set(
						tabs.all.flatMap((token) => {
							const id = known[token]
							return id === undefined ? [] : [id]
						}),
					),
				]
		const found = (await Promise.all(wanted.map(get))).filter((tab): tab is Tab => tab !== undefined)
		const urls = info.url === undefined ? undefined : [info.url].flat().map(pattern)
		return found
			.map((tab) =>
				tab.id === active
					? { url: tabs.url, title: tabs.title, ...tab, active: true, highlighted: true }
					: { ...tab, active: false, highlighted: false },
			)
			.filter((tab) => info.active !== false || !tab.active)
			.filter((tab) => urls === undefined || urls.some((url) => url.test(tab.url ?? "")))
			.filter((tab) => info.status === undefined || tab.status === info.status)
	}
	const settle = <A>(promise: Promise<A>, callback: Callback<A>): Answer<A> => {
		if (callback === undefined) return promise
		void promise.then((value) => callback(value))
		return undefined
	}
	api.query = (info, callback) => settle(query(info), callback)
	const windows = chrome?.windows
	if (windows === undefined) return
	const current = (options: WindowOptions = {}) =>
		(options.populate === true ? query({}) : Promise.resolve(undefined)).then((all) => ({
			id: -1,
			focused: true,
			incognito: false,
			alwaysOnTop: false,
			type: "normal",
			state: "normal",
			...(all !== undefined && { tabs: all }),
		}))
	for (const name of ["getCurrent", "getLastFocused"] as const)
		windows[name] = (options, callback) =>
			typeof options === "function" ? settle(current(), options) : settle(current(options), callback)
}

/** The script that tells a popup of `tabs`, as a page runs it before its own. */
export const popupScript = (tabs: PopupTabs) => `(${install.toString()})(${JSON.stringify(tabs)});`
