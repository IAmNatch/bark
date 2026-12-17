/**
 * How many Favorites sit side by side, as Arc lays them out (Arc 1.170–1.171, measured from Arc's
 * accessibility frames: 1–9 favorites at sidebar widths 100–347).
 *
 * The grid takes the most columns, up to four, that keep a tile at least 47 wide. Then it takes the fewest
 * columns that need no more rows than that, so the rows come out even: five go 3 + 2, seven 4 + 3, nine
 * 3 × 3, and four in a 200 wide sidebar 2 × 2. A short last row keeps the tile width and starts at the left.
 */

import type { BrowserState, Profile, Tab, TabId } from "@bark/protocol"

/** The narrowest a tile gets: as wide as Arc's tile is tall. */
const FAVORITE_LEAST_WIDTH = 47
/** The room between two tiles, across and down. */
const FAVORITE_GAP = 8
/** Arc never puts more than four side by side, however wide the sidebar. */
const FAVORITES_PER_ROW = 4
/** The grid is the sidebar less 8 each side. */
const FAVORITES_INSET = 16

/** The columns of a grid `width` wide that holds `count` favorites. */
export const favoritesColumns = (count: number, width: number) => {
	let widest = 1
	for (let n = FAVORITES_PER_ROW; n > 1; n--)
		if ((width - (n - 1) * FAVORITE_GAP) / n >= FAVORITE_LEAST_WIDTH) {
			widest = n
			break
		}
	if (count <= 0) return widest
	const rows = Math.ceil(count / widest)
	return Math.ceil(count / rows)
}

/** The columns of the Favorites grid in a sidebar `sidebarWidth` wide. */
export const sidebarFavoritesColumns = (count: number, sidebarWidth: number) =>
	favoritesColumns(count, sidebarWidth - FAVORITES_INSET)

/** How wide each tile of a grid of `count` favorites is, in a sidebar `sidebarWidth` wide. */
export const sidebarFavoriteWidth = (count: number, sidebarWidth: number) => {
	const columns = sidebarFavoritesColumns(count, sidebarWidth)
	return Math.max(0, (sidebarWidth - FAVORITES_INSET - (columns - 1) * FAVORITE_GAP) / columns)
}

/** Whether `profile` shows every regular profile's Favorites, in the one grid they share. */
export const sharesGrid = (browser: BrowserState, profile: Profile) =>
	browser.shareFavorites && !profile.private

/** Every regular profile's Favorites in the order they share, each with the profile it is from. */
export const sharedGrid = (browser: BrowserState) => {
	const sources = new Map<TabId, { readonly tab: Tab; readonly owner: Profile }>()
	for (const owner of browser.profiles) {
		if (owner.private) continue
		const rows = owner.id === browser.activeProfileId ? browser.tabs : owner.tabs
		for (const tab of rows)
			if (tab.zone === "Favorite" && !tab.sharedFrom) sources.set(tab.id, { tab, owner })
	}
	const order = browser.sharedFavoriteOrder ?? [...sources.keys()]
	return order.flatMap((id) => sources.get(id) ?? [])
}

/**
 * Other profiles' shared Favorites that the active profile has not opened a local page for yet, so the
 * palette can find and switch to them alongside the profile's own tabs.
 */
export const unopenedSharedFavorites = (browser: BrowserState): ReadonlyArray<Tab> => {
	const active = browser.profiles.find((each) => each.id === browser.activeProfileId)
	if (active === undefined || !sharesGrid(browser, active)) return []
	const opened = new Set(browser.tabs.flatMap((tab) => (tab.sharedFrom ? [tab.sharedFrom] : [])))
	return sharedGrid(browser).flatMap(({ tab, owner }) =>
		owner.id === active.id || (tab.favoriteKey !== undefined && opened.has(tab.favoriteKey))
			? []
			: [{ ...tab, lastShown: 0 }],
	)
}
