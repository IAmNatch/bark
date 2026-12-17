/**
 * The shell's styles as tables of rules, each a CSS-like selector and what it sets, read in order as a
 * stylesheet is: a later rule overrides an earlier one. A selector is one compound, or a parent's and its
 * own joined by ` > `, and a list of them joined by `,`. A compound is an optional tag (`*` or none for any)
 * followed by `.class`, `:not(.class)`, `[attribute]` and `[attribute=value]` tests, as `button.mod-row`, `.sidebar >
 * :not(.titlebar)` or `.address-site.editing > .address-title`. A rule can add a guard for what no
 * selector says, such as where the address bar is, and either names the values it sets or works them out.
 */

/** A part as a rule sees it: its tag, its classes and attributes, and its parent's tag and classes. */
export interface Part {
	readonly tag: string
	readonly has: (name: string) => boolean
	/** The value of its attribute `name`, or `undefined` where it has none. */
	readonly attr: (name: string) => string | undefined
	readonly inside: (name: string) => boolean
	readonly parentTag: string | undefined
}

interface Compound {
	readonly tag: string | undefined
	readonly classes: ReadonlyArray<string>
	readonly without: ReadonlyArray<string>
	readonly attrs: ReadonlyArray<readonly [name: string, value: string | undefined]>
}

const TOKEN = /([.\w-]+)|:not\(\.([\w-]+)\)|\[([\w-]+)(?:=([\w-]+))?\]|(\*)/gy

const compound = (text: string): Compound => {
	const classes: string[] = []
	const without: string[] = []
	const attrs: Array<readonly [string, string | undefined]> = []
	let tag: string | undefined
	TOKEN.lastIndex = 0
	while (TOKEN.lastIndex < text.length) {
		const at = TOKEN.lastIndex
		const token = TOKEN.exec(text)
		if (token === null) throw new Error(`Bad selector "${text}" at ${at}`)
		const [, word, not, attr, value] = token
		if (not !== undefined) without.push(not)
		else if (attr !== undefined) attrs.push([attr, value])
		else if (word !== undefined)
			for (const [i, name] of word.split(".").entries()) {
				if (i > 0) classes.push(name)
				else if (name !== "") tag = name
			}
	}
	return { tag, classes, without, attrs }
}

type Test = (part: Part) => boolean

const own = ({ tag, classes, without, attrs }: Compound): Test => {
	return (part) =>
		(tag === undefined || part.tag === tag) &&
		classes.every(part.has) &&
		!without.some(part.has) &&
		attrs.every(([name, value]) =>
			value === undefined ? part.attr(name) !== undefined : part.attr(name) === value,
		)
}

const parent = ({ tag, classes, without, attrs }: Compound): Test => {
	if (attrs.length) throw new Error("A parent's attributes are not read")
	return (part) =>
		(tag === undefined || part.parentTag === tag) &&
		classes.every(part.inside) &&
		!without.some(part.inside)
}

/** What a selector matches, worked out once. */
export const selector = (text: string): Test => {
	const alternatives = text.split(",").map((each): Test => {
		const [first, second, ...rest] = each.trim().split(/\s*>\s*/)
		if (first === undefined || rest.length) throw new Error(`Bad selector "${text}"`)
		if (second === undefined) return own(compound(first))
		const up = parent(compound(first))
		const self = own(compound(second))
		return (part) => self(part) && up(part)
	})
	return alternatives.length === 1 && alternatives[0]
		? alternatives[0]
		: (part) => alternatives.some((t) => t(part))
}

/** One rule: where it applies and what it sets there, or how it changes what is set. */
export interface Rule<P extends Part, Out> {
	readonly test: (part: P) => boolean
	readonly apply: (part: P, out: Out) => void
}

/**
 * A rule for `selectors`, set when `only` (if given) holds too. `set` is the values it sets, or a function that
 * works them out, or changes what is set, from the part.
 */
export const rule = <P extends Part, Out extends object>(
	selectors: string,
	set: Partial<Out> | ((part: P, out: Out) => void),
	only?: (part: P) => boolean,
): Rule<P, Out> => {
	const test = selector(selectors)
	return {
		test: only === undefined ? test : (part) => test(part) && only(part),
		apply: typeof set === "function" ? set : (_, out) => Object.assign(out, set),
	}
}

/**
 * A rule for the parts `test` picks, such as a declared part in some state (`part.ts`): what a selector
 * says of classes, said of a part by its name.
 */
export const where = <P extends Part, Out extends object>(
	test: (part: P) => boolean,
	set: Partial<Out> | ((part: P, out: Out) => void),
): Rule<P, Out> => ({
	test,
	apply: typeof set === "function" ? set : (_, out) => Object.assign(out, set),
})

/** A rule for every part, for what is worked out elsewhere (a tab's, the foot's, the page's own). */
export const always = <P extends Part, Out extends object>(
	apply: (part: P, out: Out) => void,
): Rule<P, Out> => ({
	test: () => true,
	apply,
})

/** Applies each rule that matches, in order, as a stylesheet cascades. */
export const cascade = <P extends Part, Out>(rules: ReadonlyArray<Rule<P, Out>>, part: P, out: Out) => {
	for (const each of rules) if (each.test(part)) each.apply(part, out)
	return out
}
