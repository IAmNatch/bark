/** A Favorite as the shared grid orders it: whose it is, and the key its place is saved under. */
interface Favorite {
	readonly favoriteKey?: string
	readonly profile: unknown
}

/**
 * The shared grid: `favorites`, given profile by profile in each one's own order, arranged by the `saved`
 * keys, with those it lacks at the end. The saved order says only which profile each place belongs to. A
 * profile's own order fills its places, so a Favorite moved while sharing was off is where it was put.
 */
export const arrangeFavorites = <T extends Favorite>(
	favorites: ReadonlyArray<T>,
	saved: ReadonlyArray<string> = [],
): Array<T> => {
	const places = new Map(saved.map((key, index) => [key, index]))
	const rank = ({ favoriteKey }: T) =>
		(favoriteKey === undefined ? undefined : places.get(favoriteKey)) ?? saved.length
	const waiting = new Map(
		favorites.map(({ profile }) => [profile, favorites.filter((each) => each.profile === profile)]),
	)
	return favorites
		.toSorted((a, b) => rank(a) - rank(b))
		.flatMap(({ profile }) => waiting.get(profile)?.shift() ?? [])
}
