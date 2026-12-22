import type { Page, PageHistory } from "@bark/engine"
import { forgetPage, recordVisit, type History, type TabId } from "@bark/protocol"
import { Context, Layer } from "effect"
import { resolve } from "./catalog.ts"
import { extensionHost } from "./extensions.ts"

type Entry = PageHistory["entries"][number]
type LocalPage = Pick<
	Page,
	| "url"
	| "title"
	| "load"
	| "canGoBack"
	| "canGoForward"
	| "goBack"
	| "goForward"
	| "history"
	| "reload"
	| "close"
	| "isDestroyed"
> & {
	readonly entry: () => Entry
}

/** The local host implements Bark's page navigation contract. History entries double as
 * document identities, so going back restores the correct scroll even for duplicate URLs. */
function localPage(initial: PageHistory, visit: (entry: Entry) => void, reload: () => void): LocalPage {
	let { entries, index } = initial
	let closed = false
	const entry = () => {
		const selected = entries[index]
		if (!selected) throw new Error("Missing current page in demo history")
		return selected
	}
	const step = (delta: number) => {
		if (closed || !entries[index + delta]) return
		index += delta
		visit(entry())
	}
	return {
		entry,
		url: () => entry().url,
		title: () => entry().title,
		history: () => ({ entries, index }),
		canGoBack: () => index > 0,
		canGoForward: () => index + 1 < entries.length,
		goBack: () => step(-1),
		goForward: () => step(1),
		load(input) {
			if (closed) return
			const next = resolve(input)
			if (next.url === entry().url) return reload()
			entries = [...entries.slice(0, index + 1), next]
			step(1)
		},
		reload: () => {
			if (!closed) reload()
		},
		close: () => {
			closed = true
		},
		isDestroyed: () => closed,
	}
}

function session(reload: () => void) {
	const pages = new Map<TabId, LocalPage>()
	const closed: PageHistory[] = []
	let visits: History = []
	const record = (entry: Entry) => {
		visits = recordVisit(visits, { ...entry, favicon: null }, Date.now())
	}
	const data = new Map<string, { owners: Set<string>; value: unknown }>()
	return {
		pages,
		closed,
		extensions: extensionHost(),
		visits: () => visits,
		forget: (url: string) => {
			visits = forgetPage(visits, url)
		},
		create(id: TabId, input: string | PageHistory, seed = false) {
			const history = typeof input === "string" ? { entries: [resolve(input)], index: 0 } : input
			const page = localPage(history, record, reload)
			pages.set(id, page)
			if (!seed) record(page.entry())
		},
		close(id: TabId) {
			const page = pages.get(id)
			if (!page) return
			closed.push(page.history())
			if (closed.length > 20) closed.shift()
			page.close()
			pages.delete(id)
		},
		state<T>(origin: string, key: string, initial: () => T): T {
			let item = data.get(key)
			if (!item) {
				item = { owners: new Set(), value: initial() }
				data.set(key, item)
			}
			item.owners.add(origin)
			return item.value as T
		},
		clear(url: string) {
			const origin = new URL(url).origin
			for (const [key, item] of data) if (item.owners.has(origin)) data.delete(key)
		},
	}
}
export type LocalSession = ReturnType<typeof session>
export class LocalEngine extends Context.Service<LocalEngine, { session: typeof session }>()(
	"bark/web/LocalEngine",
) {
	static readonly layer = Layer.succeed(this, { session })
}
