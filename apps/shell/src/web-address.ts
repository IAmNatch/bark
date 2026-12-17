import type { PageHistory } from "@bark/engine"

/** An address a page may be sent to: HTTP or HTTPS, never local files, internal URLs or embedded credentials. */
export const webAddress = (value: string) => {
	if (!URL.canParse(value)) return
	const url = new URL(value)
	if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url
}

/**
 * The history a tab takes to another engine: safe top-level URLs and titles only, ending at `destination`.
 * A site rule can start a new navigation mid-history.
 */
export const switchedHistory = (history: PageHistory | null, destination: string): PageHistory | null => {
	if (!history || !webAddress(destination)) return null
	const { entries, index } = history
	const current = entries[index]
	if (!current) return null
	const same = current.url === destination
	const retained = same ? entries : entries.slice(0, index + 1)
	if (!retained.every((entry) => webAddress(entry.url))) return null
	const urls = retained.map(({ url, title }) => ({ url, title }))
	if (!same) urls.push({ url: destination, title: "" })
	return urls.length > 1 ? { index: same ? index : urls.length - 1, entries: urls } : null
}
