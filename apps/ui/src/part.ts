/**
 * The DOM attributes Rune reads to identify named parts and their states (`Node.part`, `Node.in`).
 */

/** The DOM attribute that names the part. */
export const PART = "data-part"
/** The DOM attribute that lists the states it is in, space separated. */
export const STATES = "data-states"

/** The states a part's `data-states` lists. */
export const statesOf = (attrs: ReadonlyMap<string, string>): ReadonlyArray<string> =>
	attrs.get(STATES)?.split(" ") ?? []
