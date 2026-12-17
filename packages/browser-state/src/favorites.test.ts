import { describe, expect, it } from "vitest"
import { arrangeFavorites } from "./favorites.ts"

const work = (favoriteKey: string) => ({ profile: "work", favoriteKey })
const home = (favoriteKey: string) => ({ profile: "home", favoriteKey })
const keys = (...args: Parameters<typeof arrangeFavorites>) =>
	arrangeFavorites(...args).map((each) => each.favoriteKey)

describe("arrangeFavorites", () => {
	it("goes profile by profile until an order is saved", () => {
		expect(keys([work("a"), work("b"), home("c")])).toEqual(["a", "b", "c"])
	})

	it("interleaves profiles as saved, with new Favorites at the end", () => {
		const favorites = [work("a"), work("b"), work("new"), home("c")]
		expect(keys(favorites, ["a", "c", "b"])).toEqual(["a", "c", "b", "new"])
	})

	it("keeps each profile's own order within the places saved for it", () => {
		expect(keys([work("b"), work("a"), home("c")], ["a", "c", "b"])).toEqual(["b", "c", "a"])
	})

	it("skips saved keys whose Favorite is gone", () => {
		expect(keys([work("b"), home("c")], ["a", "c", "b"])).toEqual(["c", "b"])
	})
})
