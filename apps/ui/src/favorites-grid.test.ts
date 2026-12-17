import { describe, expect, it } from "vitest"
import { favoritesColumns, sidebarFavoritesColumns, sidebarFavoriteWidth } from "./favorites-grid.ts"

// Arc's widths are the sidebar's (measured from Arc's accessibility frames). The grid
// is 16 narrower.
describe("the Favorites grid's columns, as Arc measures", () => {
	// Arc 1.170, 29 Oct 2026: four favorites at each sidebar width.
	it.each([
		[347, 4],
		[300, 4],
		[260, 4],
		[230, 4],
		[227, 2],
		[225, 2],
		[220, 2],
		[212, 2],
		[205, 2],
		[200, 2],
		[170, 2],
		[140, 2],
		[100, 1],
	])("puts four favorites in a %i wide sidebar in %i columns", (width, columns) => {
		expect(sidebarFavoritesColumns(4, width)).toBe(columns)
	})

	// Arc 1.171, 31 Oct 2026: one to nine favorites at five widths.
	it.each([
		[347, [1, 2, 3, 4, 3, 3, 4, 4, 3]],
		[230, [1, 2, 3, 4, 3, 3, 4, 4, 3]],
		[200, [1, 2, 3, 2, 3, 3, 3, 3, 3]],
		[140, [1, 2, 2, 2, 2, 2, 2, 2, 2]],
		[100, [1, 1, 1, 1, 1, 1, 1, 1, 1]],
	])("evens out the rows in a %i wide sidebar", (width, byCount) => {
		expect(byCount.map((_, i) => sidebarFavoritesColumns(i + 1, width))).toEqual(byCount)
	})

	it("never goes past four columns, however wide", () => {
		expect(sidebarFavoritesColumns(12, 500)).toBe(4)
	})

	it("gives an empty grid the most columns that fit, for a tile dragged in", () => {
		expect(favoritesColumns(0, 331)).toBe(4)
		expect(favoritesColumns(0, 20)).toBe(1)
	})

	it("splits the grid's width among the columns, less the gaps between them", () => {
		// 230 wide: the grid is 214, so one tile is 214, two are 103 and three 66.
		expect(sidebarFavoriteWidth(1, 230)).toBe(214)
		expect(sidebarFavoriteWidth(2, 230)).toBe(103)
		expect(sidebarFavoriteWidth(3, 230)).toBe(66)
		// Five go 3 + 2, so a tile is a third of the row.
		expect(sidebarFavoriteWidth(5, 230)).toBe(66)
	})
})
