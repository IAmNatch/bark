/**
 * What a part of the shell is to the native host, in place of the web's CSS classes: one name from its
 * surface's typed list, the states it is in from that part's own typed list, and named values (a tile's
 * tint). A component declares them with `.attrs(…)`, the Rune projection reads them (`Node.part`,
 * `Node.in`), and a surface's styles are a table by part name, so a part that no style knows, or a style
 * for a part that no longer exists, does not typecheck.
 */

/** The DOM attribute that names the part. */
export const PART = "data-part"
/** The DOM attribute that lists the states it is in, space separated. */
export const STATES = "data-states"
/** The prefix of a named value of the part, as `data-tint`. */
export const VALUE = "data-"

/** A part's attributes, for a component's `.attrs`. */
export type PartAttributes = Readonly<Record<string, string | undefined>>

/** The attributes that declare a part named `name`, in `states`, with `values`. */
export const declarePart = <State extends string>(
	name: string,
	states?: Partial<Record<State, boolean>>,
	values?: Readonly<Record<string, string>>,
): PartAttributes => {
	const on = Object.entries(states ?? {})
		.filter(([, value]) => value === true)
		.map(([state]) => state)
	return {
		[PART]: name,
		[STATES]: on.length ? on.join(" ") : undefined,
		...Object.fromEntries(Object.entries(values ?? {}).map(([key, value]) => [VALUE + key, value])),
	}
}

/** The states a part's `data-states` lists. */
export const statesOf = (attrs: ReadonlyMap<string, string>): ReadonlyArray<string> =>
	attrs.get(STATES)?.split(" ") ?? []
