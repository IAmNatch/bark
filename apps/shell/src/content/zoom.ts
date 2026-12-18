/**
 * A page's zoom, kept for its site as Chromium keeps it: every page of a host in a profile is as large as
 * the last one was made, in each of its tabs and after a restart. A portable host zooms a view, whatever
 * the view shows, so the sizes are kept here and given to each view as it comes to a site (`view.ts`).
 */
import { Option, Schema } from "effect"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

/** Each profile's sites that are not at their natural size, with the size of each (1 is natural). */
const Saved = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Finite)))
const decode = Schema.decodeUnknownOption(Saved)
const encode = Schema.encodeSync(Saved)

/** What a page's zoom is kept under: its host, for a web page. Any other page keeps a zoom of its own. */
const siteOf = (url: string) => {
	const address = URL.parse(url)
	return address?.protocol === "https:" || address?.protocol === "http:" ? address.hostname : undefined
}

/** One profile's zooms, as its views read and change them. */
export interface SiteZooms {
	/** The size of the site of `url`, or nothing for a page that is no site's: that one keeps its own. */
	readonly of: (url: string) => number | undefined
	/** What the zoom of `url` is kept under, if anything: pages under the same are made one size. */
	readonly site: (url: string) => string | undefined
	/** Whether the site of `url` had another size: its other pages are then to be made this one. */
	readonly set: (url: string, zoom: number) => boolean
}

/**
 * The zooms of every profile, with those of the profiles that outlive the browser kept in `file` (none
 * are, without one). A file that does not read is no zooms at all, and is written over by the next.
 */
export const makeSiteZooms = (file: string | undefined) => {
	const read = () => {
		if (file === undefined) return undefined
		try {
			// BOUNDARY: a file on disk, read as the record this module writes or not at all.
			return Option.getOrUndefined(decode(readFileSync(file, "utf8")))
		} catch {
			return undefined
		}
	}
	const kept = new Map(
		Object.entries(read() ?? {}).map(([profile, sites]) => [profile, new Map(Object.entries(sites))]),
	)
	/** The profiles whose zooms are not written: those that end with their session. */
	const passing = new Set<string>()
	/**
	 * How many sessions each profile has open: one in each engine, beside each other, which share its one
	 * map of sizes. A profile's sizes start (or, for one that keeps nothing, are dropped) as its first opens,
	 * and go as its last closes.
	 */
	const opened = new Map<string, number>()
	const listeners = new Set<(profile: string, site: string | undefined) => void>()
	const notify = (profile: string, site: string | undefined) => {
		for (const listener of listeners) listener(profile, site)
	}
	const write = () => {
		if (file === undefined) return
		const lasting = [...kept].filter(([profile, sites]) => !passing.has(profile) && sites.size > 0)
		try {
			mkdirSync(dirname(file), { recursive: true })
			const part = `${file}.part`
			writeFileSync(
				part,
				encode(
					Object.fromEntries(
						lasting.map(([profile, sites]) => [profile, Object.fromEntries(sites)]),
					),
				),
			)
			renameSync(part, file)
		} catch {
			// The sizes hold for as long as the browser runs.
		}
	}
	return {
		/** Notifies every engine when a profile's site zoom changes or is cleared (`site` undefined: all sites). */
		subscribe: (listener: (profile: string, site: string | undefined) => void) => {
			listeners.add(listener)
			return () => {
				listeners.delete(listener)
			}
		},
		/** Clears the saved zoom of `origin`'s host (or every site of `profile` without one). */
		clear: (profile: string, origin?: string) => {
			const sites = kept.get(profile)
			if (!sites || sites.size === 0) return
			const site = origin === undefined ? undefined : siteOf(origin)
			if (origin !== undefined && site === undefined) return
			const changed = site === undefined ? sites.size > 0 : sites.delete(site)
			if (site === undefined) sites.clear()
			if (!changed) return
			if (!passing.has(profile)) write()
			notify(profile, site)
		},
		/** A profile's session opens: one that keeps nothing (`lasting` false) starts with no zooms. */
		open: (profile: string, lasting: boolean): SiteZooms => {
			const count = opened.get(profile) ?? 0
			opened.set(profile, count + 1)
			// With another engine's session of the profile open, this one shares its sizes as they are.
			if (count === 0) {
				if (lasting) passing.delete(profile)
				else {
					passing.add(profile)
					kept.delete(profile)
				}
			}
			const sites = kept.get(profile) ?? new Map<string, number>()
			kept.set(profile, sites)
			return {
				of: (url) => {
					const site = siteOf(url)
					return site === undefined ? undefined : (sites.get(site) ?? 1)
				},
				site: siteOf,
				set: (url, zoom) => {
					const site = siteOf(url)
					if (site === undefined || (sites.get(site) ?? 1) === zoom) return false
					if (zoom === 1) sites.delete(site)
					else sites.set(site, zoom)
					if (lasting) write()
					notify(profile, site)
					return true
				},
			}
		},
		/** The session closed: what would not outlive it goes now. */
		close: (profile: string) => {
			const count = (opened.get(profile) ?? 1) - 1
			if (count > 0) {
				opened.set(profile, count)
				return
			}
			opened.delete(profile)
			if (passing.delete(profile)) kept.delete(profile)
		},
	}
}

/** Where a browser whose profiles are in `root` keeps their zooms. */
export const siteZoomFile = (root: string) => join(root, "site-zoom.json")
