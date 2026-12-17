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

/**
 * Makes cells whose changes call `changed`, the browser's publish, once the change under way is whole: a cell
 * written midway through one (the overlay as another opens) must not send the UI half of it, which a
 * publish due at once, as a test's clock runs it, would.
 */
export const makeCells = (changed: () => void) => {
	let pending = false
	const settle = () => {
		pending = false
		changed()
	}
	return <A>(initial: A): Cell<A> => {
		let value = initial
		const set = (next: A) => {
			if (Object.is(next, value)) return
			value = next
			if (pending) return
			pending = true
			queueMicrotask(settle)
		}
		return {
			get: () => value,
			set,
			update: (f) => set(f(value)),
		}
	}
}
