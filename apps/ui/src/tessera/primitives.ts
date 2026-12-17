/**
 * What each `ts:*` tag Bark draws is on an HTML host: its parts, built once, marked as Tessera's web marks
 * them (`data-ts`, `data-ts-part`, `data-ts-slot`, an option as `data-<name>`), so a host's styles find them
 * by the same hooks on every platform. Props change attributes and text; the parts raise the tag's events.
 * Rune styles the hooks (`rune/TesseraStyles.ts`); the play tests read the roles and names they carry.
 */
import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { UI } from "@mapletechlabs/tessera"
import * as Revisions from "@mapletechlabs/tessera/native/revisions"
import { Schema } from "effect"
import { steppedChoice } from "../SheetControls.ts"
import { extensions } from "./extensions.ts"

/** A listener on one of a primitive's parts: the host's payload in, whether it dispatched. */
export type Listener = (payload: unknown, onMessage?: (options: View.EventOptions) => void) => boolean

export interface Events {
	readonly handlers: Readonly<Record<string, View.Handler<unknown, any>>>
	readonly dispatch: (
		event: string,
		handler: View.Handler<unknown, any>,
		payload: unknown,
		onMessage?: (options: View.EventOptions) => void,
	) => boolean
}

/** One `ts:*` element: its outer node, the node its children go in, and how it applies a prop. */
export interface Primitive<N> {
	readonly key: string
	readonly outer: N
	readonly content: N
	readonly set: (name: string, value: unknown) => void
	events: Events | undefined
	/** The slot it is, for the primitive it goes in (`ts:slot`'s `name`). */
	readonly slot?: string
	/** The row key it carries (`key`), for a list's `scrollTo({ key })`. */
	rowKey?: string
	/** Places a child itself, where its slot goes; false leaves it to the content node. */
	readonly place?: (child: N, ref: N | undefined, slot: string | undefined) => boolean
	/** The part focus and selection go to (a field's input). */
	readonly focus?: N
	/** After a patch changed anything: work out what depends on other primitives (a field's listbox). */
	readonly sync?: () => void
	readonly scrollTo?: (to: UI.ScrollTarget) => void
	/** Whether a listbox list (`role` `listbox`), and its content's id. */
	readonly listbox?: () => string | undefined
	/** A listbox row that is current: its option's id. */
	readonly currentOption?: () => string | undefined
	readonly dispose?: () => void
}

/** What a primitive builds with: the inner host's node operations, and the wrapper's shared state. */
export interface Kit<N> {
	readonly el: (tag: string, attrs?: Readonly<Record<string, string | undefined>>) => N
	readonly text: (value: string) => N
	readonly setText: (node: N, value: string) => void
	readonly attr: (node: N, name: string, value: string | undefined) => void
	readonly prop: (node: N, name: string, value: unknown) => void
	readonly append: (parent: N, child: N, ref?: N) => void
	readonly remove: (node: N) => void
	readonly on: (
		node: N,
		listeners: Readonly<Record<string, Listener>>,
		options?: Readonly<Record<string, View.EventOptions>>,
	) => void
	readonly fire: (
		primitive: Primitive<N>,
		event: string,
		payload?: unknown,
		onMessage?: (options: View.EventOptions) => void,
	) => boolean
	/** Runs once the patch is committed: a command on a part the patch made (scrolling a row into view). */
	readonly later: (run: () => void) => void
	readonly html: Html.Host["Service"]
	readonly element: (node: N) => globalThis.Element
	/** Whether the pointer is somewhere new: a row moving under a still pointer is not hovered. */
	readonly moved: (at: { readonly x: number; readonly y: number }) => boolean
	readonly id: (prefix: string) => string
	readonly ancestors: (node: N) => Iterable<N>
	readonly primitives: () => Iterable<Primitive<N>>
	readonly primitiveOf: (node: N) => Primitive<N> | undefined
}

type Make = <N>(kit: Kit<N>, key: string, props: Readonly<Record<string, unknown>>) => Primitive<N>

const textOf = (value: unknown) => (typeof value === "string" ? value : "")

const flag = <N>(kit: Kit<N>, node: N, name: string, value: unknown) =>
	kit.attr(node, `data-${name}`, value === true ? "" : undefined)

const option = <N>(kit: Kit<N>, node: N, name: string, value: unknown) =>
	kit.attr(node, `data-${name}`, typeof value === "string" ? value : undefined)

/** A Bark glyph, drawn by the host from its class (`Icon.ts`). */
export const glyph = <N>(kit: Kit<N>, name: string, part?: string) =>
	kit.el("span", { class: `icon icon-${name}`, "aria-hidden": "true", "data-ts-part": part })

/** Tessera's icon names that Bark draws under a name of its own. */
const GLYPHS = new Map([
	["arrow-left", "back"],
	["maximize", "expand"],
])

// BOUNDARY: a host's event payloads, plain data from Rune or the test host; each listener decodes its own.
const KeyPayload = Schema.Struct({
	key: Schema.String,
	ctrl: Schema.Boolean,
	alt: Schema.Boolean,
	shift: Schema.Boolean,
	meta: Schema.Boolean,
	composing: Schema.optional(Schema.Boolean),
	selectionStart: Schema.optional(Schema.NullOr(Schema.Finite)),
	selectionEnd: Schema.optional(Schema.NullOr(Schema.Finite)),
})
const decodeKey = Schema.decodeUnknownOption(KeyPayload)
const decodeValue = Schema.decodeUnknownOption(
	Schema.Struct({ value: Schema.String, inputType: Schema.optional(Schema.String) }),
)
const decodePoint = Schema.decodeUnknownOption(Schema.Struct({ x: Schema.Finite, y: Schema.Finite }))

const decodeOptions = Schema.decodeUnknownOption(
	Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
)

/**
 * A press on a button or a choice leaves the keyboard where it was, as a Mac's controls do: a sheet's field
 * keeps its keys after a click on a choice or a row's button.
 */
const HOLD_FOCUS = { mousedown: { preventDefault: "always" } } as const

/** `ctrl+alt+shift+meta+key`, in the order Tessera's `KeyChord` reads. */
export const chordOf = (key: typeof KeyPayload.Type) =>
	`${key.ctrl ? "ctrl+" : ""}${key.alt ? "alt+" : ""}${key.shift ? "shift+" : ""}${key.meta ? "meta+" : ""}${key.key}`

/** The keys a shortcut shows, one cap each: `Ctrl+Shift+T` by its words, `⌘⇧T` by its glyphs. */
const capsOf = (shortcut: string) => (shortcut.includes("+") ? shortcut.split("+") : Array.from(shortcut))

/** A modal over the page: a scrim that dismisses it, and the panel its children go in. */
const sheet: Make = (kit, key) => {
	const outer = kit.el("div", { "data-ts": key })
	const backdrop = kit.el("div", { "data-ts-part": "backdrop" })
	const panel = kit.el("div", { "data-ts-part": "panel", role: "dialog", inert: "" })
	kit.append(outer, backdrop)
	kit.append(outer, panel)
	// Closed, it stays drawn and inert, so opening only turns it on; just closed, it is `leaving` while the
	// host plays its exit.
	let open = false
	let leaving = false
	const self: Primitive<typeof outer> = {
		key,
		outer,
		content: panel,
		events: undefined,
		set: (name, value) => {
			if (name === "open") {
				const next = value === true
				leaving = next ? false : open || leaving
				open = next
				kit.attr(outer, "data-states", open ? "open" : leaving ? "leaving" : undefined)
				kit.attr(panel, "inert", open ? undefined : "")
			} else if (name === "title") kit.attr(panel, "aria-label", textOf(value) || undefined)
			else if (name === "persistent" || name === "fill") flag(kit, outer, name, value)
			else option(kit, outer, name, value)
		},
	}
	kit.on(backdrop, { pointerdown: () => kit.fire(self, "dismiss") })
	return self
}

/**
 * A search field. As a command field (`style` `bare`) it is the combobox of the listbox beside it, names
 * its current row, and gives the screen the keys it asks for before its own handling: Tab or → at the end
 * accepting the `completion`, Backspace on an empty field clearing the `token`, Return submitting.
 */
const searchField: Make = (kit, key) => {
	const outer = kit.el("label", { "data-ts": key })
	const icon = glyph(kit, "search", "icon")
	const token = kit.el("span", { "data-ts-part": "token", hidden: "" })
	const tokenText = kit.text("")
	kit.append(token, tokenText)
	const box = kit.el("span", { "data-ts-part": "box" })
	// The completion lies over the input in its type: the typed text, unseen, holds the rest's place.
	const completion = kit.el("span", { "data-ts-part": "completion", "aria-hidden": "true", hidden: "" })
	const typed = kit.el("span", { "data-ts-part": "typed" })
	const typedText = kit.text("")
	const rest = kit.el("span", { "data-ts-part": "rest" })
	const restText = kit.text("")
	kit.append(typed, typedText)
	kit.append(rest, restText)
	kit.append(completion, typed)
	kit.append(completion, rest)
	const input = kit.el("input", {
		"data-ts-part": "input",
		type: "text",
		spellcheck: "false",
		autocomplete: "off",
		"aria-label": "Search",
	})
	kit.append(box, completion)
	kit.append(box, input)
	for (const part of [icon, token, box]) kit.append(outer, part)

	let field = Revisions.initial
	let placeholder = ""
	let label: string | undefined
	let suggestion = ""
	let keys: ReadonlySet<string> = new Set()
	let tokened = false
	const named = () => kit.attr(input, "aria-label", label ?? (placeholder || "Search"))
	const shown = () => {
		const offered = suggestion !== ""
		kit.attr(completion, "hidden", offered ? undefined : "")
		kit.setText(typedText, field.text)
		kit.setText(restText, suggestion)
		kit.attr(input, "data-completion", offered ? suggestion : undefined)
	}
	const change = (step: ReturnType<typeof Revisions.edit>) => {
		field = step.field
		shown()
		if (step.change !== undefined) kit.fire(self, "change", { ...step.change })
	}
	let combobox: { list: string; option: string | undefined } | undefined
	const self: Primitive<typeof outer> = {
		key,
		outer,
		content: outer,
		focus: input,
		events: undefined,
		set: (name, value) => {
			if (name === "placeholder") {
				placeholder = textOf(value)
				kit.attr(input, "placeholder", placeholder)
				named()
			} else if (name === "label") {
				label = typeof value === "string" ? value : undefined
				named()
			} else if (name === "value") {
				const incoming = Revisions.decode(value)
				if (incoming === undefined) return
				const step = Revisions.receive(field, incoming)
				if (step.field.text !== field.text) kit.prop(input, "value", step.field.text)
				change(step)
			} else if (name === "completion") {
				suggestion = textOf(value)
				shown()
			} else if (name === "token") {
				const words = textOf(value)
				tokened = words !== ""
				kit.setText(tokenText, words)
				kit.attr(token, "hidden", words === "" ? "" : undefined)
				kit.attr(token, "aria-label", words === "" ? undefined : `Searching ${words}`)
				flag(kit, outer, "tokened", words !== "")
			} else if (name === "tokenColor")
				kit.attr(token, "data-color", typeof value === "string" ? value : undefined)
			else if (name === "keys") {
				keys = new Set(Array.isArray(value) ? value.filter((each) => typeof each === "string") : [])
				kit.attr(input, "data-keys", keys.size ? [...keys].join(" ") : undefined)
			} else if (name === "shortcut") kit.attr(input, "aria-keyshortcuts", textOf(value) || undefined)
			else option(kit, outer, name, value)
		},
		place: (child, ref, slot) => {
			// Its only children are its slots: what leads it stands in the search glyph's place, what trails
			// it at its end.
			if (slot === "leading") {
				kit.append(outer, child, icon)
				kit.attr(icon, "hidden", "")
			} else kit.append(outer, child, ref)
			return true
		},
		// Beside a listbox it is its combobox: the listbox under its nearest ancestor that has one, short of
		// its own sheet's edge, so another sheet's list (a closed palette's) is never its.
		sync: () => {
			const sheets = new Set<typeof outer>()
			for (const each of kit.primitives()) if (each.key === "sheet") sheets.add(each.outer)
			const above = [...kit.ancestors(outer)]
			const edge = above.findIndex((each) => sheets.has(each))
			const mine = edge < 0 ? above : above.slice(0, edge + 1)
			let found: { depth: number; list: Primitive<typeof outer> } | undefined
			for (const each of kit.primitives()) {
				if (each.listbox?.() === undefined) continue
				for (const above of kit.ancestors(each.outer)) {
					const depth = mine.indexOf(above)
					if (depth < 0) continue
					if (found === undefined || depth < found.depth) found = { depth, list: each }
					break
				}
			}
			const list = found?.list.listbox?.()
			let current: string | undefined
			if (found !== undefined)
				for (const each of kit.primitives()) {
					const row = each.currentOption?.()
					if (row === undefined) continue
					for (const above of kit.ancestors(each.outer))
						if (above === found.list.outer) {
							current = row
							break
						}
					if (current !== undefined) break
				}
			if (combobox?.list === list && combobox?.option === current) return
			combobox = list === undefined ? undefined : { list, option: current }
			kit.attr(input, "role", list === undefined ? undefined : "combobox")
			kit.attr(input, "aria-controls", list)
			kit.attr(input, "aria-expanded", list === undefined ? undefined : "true")
			kit.attr(input, "aria-autocomplete", list === undefined ? undefined : "list")
			kit.attr(input, "aria-activedescendant", current)
		},
	}
	kit.on(
		input,
		{
			input: (payload) => {
				const typedValue = decodeValue(payload)
				if (typedValue._tag === "None") return false
				// The host keeps what it was last given: this is what the field holds now.
				const { value, inputType } = typedValue.value
				kit.prop(input, "value", value)
				change(
					Revisions.edit(
						field,
						value,
						inputType === undefined ? undefined : inputType.startsWith("insert"),
					),
				)
				return true
			},
			keydown: (payload, onMessage) => {
				const decoded = decodeKey(payload)
				if (decoded._tag === "None") return false
				const pressed = decoded.value
				if (pressed.composing === true) return false
				// A key the field gives the screen is the screen's, in place of the field's own handling: its
				// default goes, whatever the screen's handler asked of the event.
				const taken =
					onMessage === undefined
						? undefined
						: (options: View.EventOptions) => onMessage({ ...options, preventDefault: true })
				const chord = chordOf(pressed)
				if (keys.has(chord)) return kit.fire(self, "key", { chord }, taken)
				const plain = !pressed.shift && !pressed.ctrl && !pressed.alt && !pressed.meta
				const end = field.text.length
				const atEnd = (pressed.selectionStart ?? end) === end && (pressed.selectionEnd ?? end) === end
				if (
					suggestion !== "" &&
					plain &&
					(pressed.key === "Tab" || (pressed.key === "ArrowRight" && atEnd))
				)
					return kit.fire(self, "accept", {}, taken)
				if (
					tokened &&
					pressed.key === "Backspace" &&
					field.text === "" &&
					(pressed.selectionEnd ?? 0) === 0
				)
					return kit.fire(self, "clearToken", {}, taken)
				if (pressed.key === "Enter")
					return kit.fire(self, "submit", { ...Revisions.current(field) }, taken)
				return false
			},
		},
		{ keydown: { preventDefault: true } },
	)
	return self
}

/** A list; as a `listbox`, the options a field drives. */
const list: Make = (kit, key) => {
	const outer = kit.el("div", { "data-ts": key })
	// Where `scrollTo({ to: "start" })` goes: before every row.
	const start = kit.el("span", { "data-ts-part": "start", "aria-hidden": "true" })
	kit.append(outer, start)
	let listbox: string | undefined
	const self: Primitive<typeof outer> = {
		key,
		outer,
		content: outer,
		events: undefined,
		set: (name, value) => {
			if (name === "label") kit.attr(outer, "aria-label", textOf(value) || undefined)
			else if (name === "role") {
				listbox = value === "listbox" ? kit.id("ts-listbox") : undefined
				kit.attr(outer, "role", value === "listbox" ? "listbox" : undefined)
				kit.attr(outer, "id", listbox)
				option(kit, outer, name, value)
			} else if (typeof value === "boolean" || value === undefined) flag(kit, outer, name, value)
			else option(kit, outer, name, value)
		},
		listbox: () => listbox,
		scrollTo: (to) => {
			if ("to" in to && to.to === "start")
				kit.html.scrollIntoView(kit.element(start), { block: "start" })
			else if ("key" in to)
				for (const each of kit.primitives()) {
					if (each.rowKey !== to.key) continue
					for (const above of kit.ancestors(each.outer))
						if (above === outer) {
							kit.html.scrollIntoView(kit.element(each.outer), {
								block: to.center === true ? "center" : "nearest",
							})
							return
						}
				}
		},
	}
	return self
}

/**
 * A row: its leading slot, title, detail on the title's line, its trailing slot and its shortcut's key
 * caps. In a listbox it is an option; `current` is the keyboard's row, kept in view.
 */
const item: Make = (kit, key) => {
	const outer = kit.el("div", { "data-ts": key })
	const id = kit.id("ts-option")
	const control = kit.el("div", { "data-ts-part": "control", id })
	const title = kit.el("span", { "data-ts-part": "title" })
	const titleText = kit.text("")
	const detail = kit.el("span", { "data-ts-part": "detail" })
	const detailText = kit.text("")
	kit.append(title, titleText)
	kit.append(detail, detailText)
	kit.append(control, title)
	kit.append(control, detail)
	kit.append(outer, control)
	let shortcut: typeof outer | undefined
	let current = false
	let disabled = false
	let isOption = false
	const self: Primitive<typeof outer> = {
		key,
		outer,
		content: control,
		// The row's box is its control: where it is clicked, measured and focused.
		focus: control,
		events: undefined,
		set: (name, value) => {
			if (name === "title") kit.setText(titleText, textOf(value))
			else if (name === "detail") kit.setText(detailText, textOf(value))
			else if (name === "disabled") {
				disabled = value === true
				flag(kit, outer, "disabled", disabled)
				kit.attr(control, "aria-disabled", disabled ? "true" : undefined)
			} else if (name === "current") {
				const next = value === true
				if (next && !current)
					kit.later(() => kit.html.scrollIntoView(kit.element(control), { block: "nearest" }))
				current = next
				flag(kit, outer, "current", next)
				if (isOption) kit.attr(control, "aria-selected", current ? "true" : "false")
			} else if (name === "shortcut") {
				if (shortcut !== undefined) kit.remove(shortcut)
				shortcut = undefined
				const words = textOf(value)
				if (words === "") return
				shortcut = kit.el("span", { "data-ts-part": "shortcut", "aria-label": words })
				for (const cap of capsOf(words)) {
					const kbd = kit.el("kbd")
					kit.append(kbd, kit.text(cap))
					kit.append(shortcut, kbd)
				}
				kit.append(control, shortcut)
			} else if (typeof value === "boolean" || value === undefined) flag(kit, outer, name, value)
			else if (typeof value === "string") option(kit, outer, name, value)
		},
		place: (child, ref, slot) => {
			if (slot === "leading") kit.append(control, child, title)
			// What trails it, then the actions it offers, stand before its shortcut's caps.
			else if ((slot === "trailing" || slot === "actions") && shortcut !== undefined)
				kit.append(control, child, shortcut)
			else kit.append(control, child, ref)
			return true
		},
		// In a listbox (the nearest list above it) it is an option, selected while current.
		sync: () => {
			let inListbox = false
			for (const above of kit.ancestors(outer)) {
				const owner = kit.primitiveOf(above)
				if (owner?.key !== "list") continue
				inListbox = owner.listbox?.() !== undefined
				break
			}
			if (inListbox === isOption) return
			isOption = inListbox
			kit.attr(control, "role", isOption ? "option" : undefined)
			kit.attr(control, "aria-selected", isOption ? (current ? "true" : "false") : undefined)
		},
		currentOption: () => (isOption && current ? id : undefined),
	}
	kit.on(control, {
		click: (_payload, onMessage) => (disabled ? false : kit.fire(self, "press", {}, onMessage)),
		pointerenter: (payload) => {
			const at = decodePoint(payload)
			return at._tag === "Some" && kit.moved(at.value) && kit.fire(self, "hover")
		},
	})
	return self
}

/** A titled group of rows. */
const section: Make = (kit, key) => {
	const outer = kit.el("section", { "data-ts": key })
	const title = kit.el("h2", { "data-ts-part": "title" })
	const titleText = kit.text("")
	kit.append(title, titleText)
	const content = kit.el("div", { "data-ts-part": "content", role: "group" })
	kit.append(outer, title)
	kit.append(outer, content)
	return {
		key,
		outer,
		content,
		events: undefined,
		set: (name, value) => {
			if (name === "title") {
				kit.setText(titleText, textOf(value))
				kit.attr(content, "aria-label", textOf(value) || undefined)
			} else if (typeof value === "boolean" || value === undefined) flag(kit, outer, name, value)
			else option(kit, outer, name, value)
		},
	}
}

/** Text, or a layout box: its options as hooks, its children inside it. */
const box =
	(tag: string): Make =>
	(kit, key) => {
		const outer = kit.el(tag, { "data-ts": key })
		return {
			key,
			outer,
			content: outer,
			events: undefined,
			set: (name, value) => {
				if (typeof value === "boolean" || value === undefined) flag(kit, outer, name, value)
				else option(kit, outer, name, value)
			},
		}
	}

/** A button: its icon, then its label, which names it either way. */
const button: Make = (kit, key) => {
	const outer = kit.el("button", { "data-ts": key, type: "button" })
	let icon: typeof outer | undefined
	let words = ""
	let iconOnly = false
	let disabled = false
	let toggle = false
	let selected = false
	const pressed = () =>
		kit.attr(outer, "aria-pressed", toggle || selected ? (selected ? "true" : "false") : undefined)
	// Its words, or none: an icon-only button holds no text node, which a host would draw as an empty run.
	// Words that come back get a new node, as a host may keep what it knew of a removed one.
	let label: typeof outer | undefined
	const drawn = () => {
		const text = iconOnly ? "" : words
		if (text === "") {
			if (label !== undefined) kit.remove(label)
			label = undefined
		} else if (label === undefined) {
			label = kit.text(text)
			kit.append(outer, label)
		} else kit.setText(label, text)
	}
	const self: Primitive<typeof outer> = {
		key,
		outer,
		content: outer,
		focus: outer,
		events: undefined,
		set: (name, value) => {
			if (name === "label") {
				words = textOf(value)
				kit.attr(outer, "aria-label", words || undefined)
				kit.attr(outer, "title", words || undefined)
				drawn()
			} else if (name === "icon") {
				if (icon !== undefined) kit.remove(icon)
				icon = typeof value === "string" ? glyph(kit, GLYPHS.get(value) ?? value, "icon") : undefined
				// Before its words, or last while it has none.
				if (icon !== undefined) kit.append(outer, icon, label)
			} else if (name === "iconOnly") {
				iconOnly = value === true
				flag(kit, outer, name, value)
				drawn()
			} else if (name === "disabled") {
				disabled = value === true
				kit.attr(outer, "disabled", disabled ? "" : undefined)
				flag(kit, outer, name, value)
			} else if (name === "toggle") {
				toggle = value === true
				flag(kit, outer, name, value)
				pressed()
			} else if (name === "selected") {
				selected = value === true
				flag(kit, outer, name, value)
				pressed()
			} else if (typeof value === "boolean" || value === undefined) flag(kit, outer, name, value)
			else option(kit, outer, name, value)
		},
	}
	kit.on(
		outer,
		{
			click: (_payload, onMessage) => (disabled ? false : kit.fire(self, "press", {}, onMessage)),
			mousedown: () => false,
		},
		HOLD_FOCUS,
	)
	return self
}

/**
 * A group of choices, one picked (`style` `segmented`: a row of them in a track). Its label names the group,
 * shown unless `labelHidden`; each choice is a radio that raises `change` with what it picks.
 */
const choiceGroup: Make = (kit, key) => {
	const outer = kit.el("div", { "data-ts": key })
	const label = kit.el("span", { "data-ts-part": "label" })
	const labelText = kit.text("")
	kit.append(label, labelText)
	const choices = kit.el("div", { "data-ts-part": "choices", role: "radiogroup" })
	kit.append(outer, label)
	kit.append(outer, choices)
	let options: ReadonlyArray<{ readonly value: string; readonly label: string }> = []
	let selected: ReadonlySet<string> = new Set()
	let drawn: Array<{ readonly value: string; readonly node: typeof outer }> = []
	const self: Primitive<typeof outer> = {
		key,
		outer,
		content: outer,
		events: undefined,
		set: (name, value) => {
			if (name === "label") {
				kit.setText(labelText, textOf(value))
				kit.attr(choices, "aria-label", textOf(value) || undefined)
			} else if (name === "labelHidden") kit.attr(label, "hidden", value === true ? "" : undefined)
			else if (name === "options") {
				const decoded = decodeOptions(value)
				options = decoded._tag === "Some" ? decoded.value : []
				draw()
			} else if (name === "selected") {
				selected = new Set(
					Array.isArray(value) ? value.filter((each) => typeof each === "string") : [],
				)
				draw()
			} else if (typeof value === "boolean" || value === undefined) flag(kit, outer, name, value)
			else option(kit, outer, name, value)
		},
	}
	// Each choice is made again when the options change; a pick only marks them.
	const draw = () => {
		const same =
			drawn.length === options.length && options.every((each, at) => drawn[at]?.value === each.value)
		if (!same) {
			for (const each of drawn) kit.remove(each.node)
			drawn = options.map((each) => {
				const choice = kit.el("button", {
					type: "button",
					role: "radio",
					"data-ts-part": "choice",
					"data-value": each.value,
				})
				kit.append(choice, kit.text(each.label))
				kit.on(
					choice,
					{
						click: (_payload, onMessage) =>
							kit.fire(self, "change", { selected: [each.value] }, onMessage),
						mousedown: () => false,
						// The arrows step the pick round the group, as a radio group's do.
						keydown: (payload, onMessage) => {
							const decoded = decodeKey(payload)
							if (decoded._tag === "None") return false
							const values = options.map((option) => option.value)
							const next = steppedChoice(
								values,
								values.find((value) => selected.has(value)) ?? each.value,
								decoded.value.key,
							)
							if (next === undefined) return false
							const taken =
								onMessage === undefined
									? undefined
									: (eventOptions: View.EventOptions) =>
											onMessage({ ...eventOptions, preventDefault: true })
							return kit.fire(self, "change", { selected: [next] }, taken)
						},
					},
					{ ...HOLD_FOCUS, keydown: { preventDefault: true } },
				)
				kit.append(choices, choice)
				return { value: each.value, node: choice }
			})
		}
		// One Tab stop for the group: the pick, or the first choice while nothing is picked.
		const stop = options.find((each) => selected.has(each.value))?.value ?? options[0]?.value
		for (const [at, each] of options.entries()) {
			const choice = drawn[at]?.node
			if (choice === undefined) continue
			const on = selected.has(each.value)
			kit.attr(choice, "tabindex", each.value === stop ? "0" : "-1")
			kit.attr(choice, "aria-checked", on ? "true" : "false")
			kit.attr(choice, "data-selected", on ? "" : undefined)
		}
	}
	return self
}

/** What a list says when it has nothing: a title, a line under it, and an action. */
const emptyState: Make = (kit, key) => {
	const outer = kit.el("div", { "data-ts": key })
	const title = kit.el("strong", { "data-ts-part": "title", hidden: "" })
	const titleText = kit.text("")
	kit.append(title, titleText)
	const description = kit.el("p", { "data-ts-part": "description", hidden: "" })
	const descriptionText = kit.text("")
	kit.append(description, descriptionText)
	kit.append(outer, title)
	kit.append(outer, description)
	const words = (node: typeof outer, text: typeof outer, value: unknown) => {
		kit.setText(text, textOf(value))
		kit.attr(node, "hidden", textOf(value) === "" ? "" : undefined)
	}
	return {
		key,
		outer,
		content: outer,
		events: undefined,
		set: (name, value) => {
			if (name === "title") words(title, titleText, value)
			else if (name === "description") words(description, descriptionText, value)
			else if (typeof value === "string") option(kit, outer, name, value)
		},
	}
}

/** A named slot: content a primitive places where that slot goes. */
const slot: Make = (kit, key, props) => {
	const name = textOf(props.name)
	const outer = kit.el("div", { "data-ts": key, "data-ts-slot": name })
	// What an item offers is reached by the pointer and its shortcut, not by Tab: each row's button would
	// otherwise be a stop, hidden ones too.
	const place =
		name === "actions"
			? (child: typeof outer, ref: typeof outer | undefined) => {
					kit.append(outer, child, ref)
					kit.attr(child, "tabindex", "-1")
					return true
				}
			: undefined
	return { key, outer, content: outer, slot: name, events: undefined, set: () => {}, place }
}

/**
 * A platform extension: one Bark draws (`extensions.ts`) by its `args`, else its fallback slot. The fallback
 * of one Bark draws waits unseen.
 */
const ext: Make = (kit, key, props) => {
	const drawing = extensions.get(textOf(props.ext))?.create(kit)
	const outer = drawing?.node ?? kit.el("div", { "data-ts": key })
	const unseen = kit.el("div", { hidden: "" })
	if (drawing !== undefined) kit.append(outer, unseen)
	return {
		key,
		outer,
		content: outer,
		events: undefined,
		set: (name, value) => {
			if (name === "args") drawing?.set(value)
		},
		place: (child, ref, name) => {
			if (drawing !== undefined && name === "fallback") kit.append(unseen, child)
			else kit.append(outer, child, ref)
			return true
		},
	}
}

/** A controlled single-line text field: its label, its input, and its error state. */
const textField: Make = (kit, key) => {
	const outer = kit.el("label", { "data-ts": key })
	const label = kit.el("span", { "data-ts-part": "label", hidden: "" })
	const labelText = kit.text("")
	kit.append(label, labelText)
	const input = kit.el("input", {
		"data-ts-part": "input",
		type: "text",
		spellcheck: "false",
		autocomplete: "off",
	})
	kit.append(outer, label)
	kit.append(outer, input)
	let field = Revisions.initial
	const change = (step: ReturnType<typeof Revisions.edit>) => {
		field = step.field
		if (step.change !== undefined) kit.fire(self, "change", { ...step.change })
	}
	const self: Primitive<typeof outer> = {
		key,
		outer,
		content: outer,
		focus: input,
		events: undefined,
		set: (name, value) => {
			if (name === "label") {
				const words = textOf(value)
				kit.setText(labelText, words)
				kit.attr(label, "hidden", words === "" ? "" : undefined)
				kit.attr(input, "aria-label", words || undefined)
			} else if (name === "placeholder") {
				kit.attr(input, "placeholder", textOf(value) || undefined)
			} else if (name === "value") {
				const incoming = Revisions.decode(value)
				if (incoming === undefined) return
				const step = Revisions.receive(field, incoming)
				if (step.field.text !== field.text) kit.prop(input, "value", step.field.text)
				change(step)
			} else if (name === "error") {
				const words = textOf(value)
				kit.attr(input, "aria-invalid", words === "" ? undefined : "true")
				flag(kit, outer, "error", words !== "")
			} else if (name === "disabled") {
				kit.attr(input, "disabled", value === true ? "" : undefined)
				flag(kit, outer, name, value)
			} else if (typeof value === "boolean" || value === undefined) flag(kit, outer, name, value)
			else option(kit, outer, name, value)
		},
	}
	kit.on(input, {
		input: (payload) => {
			const typedValue = decodeValue(payload)
			if (typedValue._tag === "None") return false
			const { value, inputType } = typedValue.value
			kit.prop(input, "value", value)
			change(
				Revisions.edit(
					field,
					value,
					inputType === undefined ? undefined : inputType.startsWith("insert"),
				),
			)
			return true
		},
		keydown: (payload, onMessage) => {
			const decoded = decodeKey(payload)
			if (decoded._tag === "None" || decoded.value.composing === true) return false
			if (decoded.value.key !== "Enter") return false
			return kit.fire(self, "submit", { ...Revisions.current(field) }, onMessage)
		},
	})
	return self
}

/** A callout banner: an alert or status line with an optional action slot. */
const banner: Make = (kit, key) => {
	const outer = kit.el("div", { "data-ts": key, role: "status" })
	const title = kit.el("strong", { "data-ts-part": "title", hidden: "" })
	const titleText = kit.text("")
	kit.append(title, titleText)
	const description = kit.el("p", { "data-ts-part": "description", hidden: "" })
	const descriptionText = kit.text("")
	kit.append(description, descriptionText)
	kit.append(outer, title)
	kit.append(outer, description)
	const words = (node: typeof outer, text: typeof outer, value: unknown) => {
		kit.setText(text, textOf(value))
		kit.attr(node, "hidden", textOf(value) === "" ? "" : undefined)
	}
	return {
		key,
		outer,
		content: outer,
		events: undefined,
		set: (name, value) => {
			if (name === "title") words(title, titleText, value)
			else if (name === "description") words(description, descriptionText, value)
			else if (name === "tone") {
				const tone = textOf(value)
				kit.attr(outer, "role", tone === "danger" || tone === "warning" ? "alert" : "status")
				option(kit, outer, name, value)
			} else if (typeof value === "boolean" || value === undefined) flag(kit, outer, name, value)
			else option(kit, outer, name, value)
		},
	}
}

const makers = new Map<string, Make>(
	Object.entries({
		sheet,
		searchField,
		textField,
		banner,
		list,
		item,
		section,
		text: box("span"),
		stack: box("div"),
		choiceGroup,
		emptyState,
		scroll: box("div"),
		spacer: box("span"),
		button,
		slot,
		ext,
	}),
)

/** The tags Bark draws: a screen naming another fails as it mounts, never drawing a part of it. */
export const drawn: ReadonlyArray<string> = [...makers.keys()]

export const create = <N>(kit: Kit<N>, tag: string, props: Readonly<Record<string, unknown>>) => {
	const key = tag.slice("ts:".length)
	const make = makers.get(key)
	if (make === undefined)
		throw new Error(`Bark draws no ${tag}: it draws ${drawn.map((each) => `ts:${each}`).join(", ")}`)
	return make(kit, key, props)
}
