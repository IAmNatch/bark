/**
 * State the UI is drawn from, held so that changing it sends the UI the state: a write that changes a
 * cell's value schedules the browser's throttled publish (`publish` in `browser.ts`), so what changes it
 * need not remember to. A write of the same value (by identity) publishes nothing.
 */

export interface Cell<A> {
	readonly get: () => A
	/** Sets the value, publishing if it changed. */
	readonly set: (value: A) => void
	/** Sets the value to `f` of the current one, publishing if it changed. */
	readonly update: (f: (value: A) => A) => void
}

/** Makes cells whose changes call `changed`: the browser's publish. */
export const makeCells =
	(changed: () => void) =>
	<A>(initial: A): Cell<A> => {
		let value = initial
		const set = (next: A) => {
			if (Object.is(next, value)) return
			value = next
			changed()
		}
		return {
			get: () => value,
			set,
			update: (f) => set(f(value)),
		}
	}
