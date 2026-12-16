/**
 * The model fuzzer's checks on the UI's documents themselves, apart from the browser's state: what a person
 * and a screen reader find in them after every step, and, at the end of a run, that every component's
 * `update` gives again what it gave (Effect UI's `Story.fromLog`).
 */
import { HtmlLocator } from "@effect/ui/html/testing"
import { Locator, Story, type TestHost } from "@effect/ui/testing"
import type { Component, MessageLog } from "@effect/ui"

/** Roles a person presses or types in, which a screen reader must be able to name. */
const NAMED_ROLES = [
	"button",
	"link",
	"menuitem",
	"menuitemcheckbox",
	"menuitemradio",
	"option",
	"tab",
	"switch",
	"checkbox",
	"radio",
	"combobox",
	"textbox",
	"searchbox",
	"slider",
	"dialog",
	"menu",
	"listbox",
] as const

/** Controls that must not hold another: a press on the inner one would be the outer one's too. */
const PRESSABLE = new Set(["button", "a"])

/** Attributes that name other elements of the document by id. */
const ID_REFS = ["aria-labelledby", "aria-describedby", "aria-activedescendant", "aria-owns"] as const

/** What a value the view forgot to format turns into on screen. */
const LEAKED = /\b(undefined|NaN)\b|\[object Object\]/

const attrOf = (node: Locator.Node, name: string) => node.attrs?.[name]

/** Text drawn in the document, the text nodes' own: a value of an attribute is not drawn. */
const ownText = (node: Locator.Node) =>
	(node.children ?? []).flatMap((child) => (child.tag === undefined && child.text ? [child.text] : []))

const label = (node: Locator.Node) => {
	const id = attrOf(node, "id")
	const cls = attrOf(node, "class")
	return "<" + node.tag + (id ? "#" + id : "") + (cls ? "." + cls.split(/\s+/)[0] : "") + ">"
}

/**
 * What is wrong in a document: a control with no name, two elements with one id, a reference to an id that
 * is not there, a control inside another, or a value drawn raw. Each problem names the document.
 */
export const documentProblems = (name: string, root: TestHost.TestNode): ReadonlyArray<string> => {
	const problems: Array<string> = []
	const elements = Locator.elements<Locator.Node>(root).filter((node) => node.tag !== undefined)
	const ids = new Map<string, number>()
	for (const node of elements) {
		const id = attrOf(node, "id")
		if (id !== undefined && id !== "") ids.set(id, (ids.get(id) ?? 0) + 1)
	}
	for (const [id, count] of ids)
		if (count > 1) problems.push(`${name}: ${count} elements have the id "${id}"`)

	for (const node of elements) {
		for (const attr of ID_REFS) {
			const value = attrOf(node, attr)
			if (value === undefined) continue
			for (const ref of value.split(/\s+/).filter(Boolean))
				if (!ids.has(ref))
					problems.push(`${name}: ${label(node)}'s ${attr} names "${ref}", which is not there`)
		}
		const forId = node.tag === "label" ? attrOf(node, "for") : undefined
		if (forId !== undefined && forId !== "" && !ids.has(forId))
			problems.push(`${name}: a label is for "${forId}", which is not there`)

		for (const text of ownText(node))
			if (LEAKED.test(text))
				problems.push(`${name}: ${label(node)} draws ${JSON.stringify(text.slice(0, 60))}`)
		for (const attr of ["aria-label", "title", "placeholder", "alt"])
			if (LEAKED.test(attrOf(node, attr) ?? ""))
				problems.push(`${name}: ${label(node)}'s ${attr} is ${JSON.stringify(attrOf(node, attr))}`)
	}

	// No press-able control holds another.
	const nested = (node: Locator.Node, inside: Locator.Node | undefined): void => {
		const pressable = node.tag !== undefined && PRESSABLE.has(node.tag)
		if (pressable && inside !== undefined)
			problems.push(`${name}: ${label(node)} is inside ${label(inside)}, so a press on it presses both`)
		for (const child of node.children ?? []) nested(child, pressable ? node : inside)
	}
	nested(root, undefined)

	// Every shown control has a name a screen reader can say.
	for (const role of NAMED_ROLES)
		for (const node of HtmlLocator.queryAllByRole(root, role))
			if (HtmlLocator.nameOf(root, node).trim() === "")
				problems.push(`${name}: a ${role} ${label(node)} has no accessible name`)

	// The option a listbox or combobox points at is one of its shown options.
	for (const node of elements) {
		const active = attrOf(node, "aria-activedescendant")
		if (active === undefined || active === "") continue
		const target = elements.find((each) => attrOf(each, "id") === active)
		if (target && HtmlLocator.roleOf(root, target) === undefined)
			problems.push(`${name}: ${label(node)}'s active descendant "${active}" has no role`)
	}
	return problems
}

/**
 * Replays every instance a document mounted, message by message, through its own `update` with the props
 * and query results it was given, and names each whose Model, Commands or events came out otherwise: an
 * `update` that read the clock, a random number or something mutable outside its Model.
 */
export const replayProblems = (name: string, log: ReadonlyArray<MessageLog.Entry>): ReadonlyArray<string> => {
	const problems: Array<string> = []
	const seen = new Set<string>()
	for (const entry of log) {
		if (entry._tag !== "Mounted" || seen.has(entry.path)) continue
		seen.add(entry.path)
		const replay = Story.fromLog(
			// SAFETY: the log's `component` is the component that mounted at this path; fromLog only needs it
			// to be one, and the log entries it replays are that component's own.
			entry.component as Component.Component<any, any, any, any, any, any, any, any, any>,
			log,
			{ path: entry.path },
		)
		const divergence = replay.divergence
		if (divergence !== undefined)
			problems.push(
				`${name}: ${entry.path} replays otherwise at #${divergence.seq} (${tagOf(divergence.message)})`,
			)
	}
	return problems
}

const tagOf = (message: unknown) =>
	typeof message === "object" && message !== null && "_tag" in message ? String(message._tag) : "message"
