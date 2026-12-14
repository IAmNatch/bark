/**
 * What an extension's toolbar popup is told of Bark's tabs. Bark's Chromium pages are Alloy-style CEF
 * browsers (on macOS a browser in a view of the app's own always is), which Chrome's extension system
 * gives tab ids (`tabs.get`, `sender.tab`) but no window: `tabs.query` never finds them, and the popup,
 * itself one of those pages, has no "current window" with the tab it was opened over. This runs in the
 * popup before its own scripts and answers `tabs.query`, `windows.getCurrent` and `windows.getLastFocused`
 * from Bark's tabs: the one the popup was opened over is the active tab of the current window.
 *
 * Chrome grants an extension the tab its button was clicked on (`activeTab`), and a popup then reads that
 * tab's address and title. Bark's button is not Chrome's and grants nothing, so the popup is told the
 * active tab's address and title here, as the grant would have shown it; what else the grant allows
 * (scripting the tab without host permissions) it is still refused.
 */

/** Bark's tabs of the profile, by the id extensions know each by, and the one the popup is over. */
export interface PopupTabs {
	readonly active: number | undefined
	readonly all: ReadonlyArray<number>
	/** The active tab's address and title, as `activeTab` shows them. */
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
/** The part of the popup's `chrome` this reads and replaces. */
interface ChromeApi {
	readonly runtime?: { readonly lastError?: unknown }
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
		const ids = onlyActive ? (tabs.active === undefined ? [] : [tabs.active]) : tabs.all
		const found = (await Promise.all(ids.map(get))).filter((tab): tab is Tab => tab !== undefined)
		const urls = info.url === undefined ? undefined : [info.url].flat().map(pattern)
		return found
			.map((tab) =>
				tab.id === tabs.active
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
