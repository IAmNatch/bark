/**
 * Tessera on Bark's hosts. `wrapHost` wraps an HTML host (Rune's, or Effect UI's test host) so each `ts:*`
 * element gets the parts its primitive builds (`primitives.ts`), as Tessera's web host wraps the DOM; every
 * other element passes through. Commands act on a control's part, such as a field's input. Each host
 * supplies its own focus and selection readback.
 */
import { Renderer, type View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Spec, UI } from "@mapletechlabs/tessera"
import { link, profileFrom } from "@mapletechlabs/tessera/native/capabilities"
import { Effect, Schema } from "effect"
import { create, type Kit, type Listener, type Primitive } from "./primitives.ts"

type Handlers = Readonly<Record<string, View.Handler<unknown, any>>>

// Check optional bindings where Rune installs a prop, slot or listener.
const bindings = profileFrom(["textField.secret", "toggle.indeterminate"])
const checkProp = (key: string, name: string, value: unknown) => {
	if (value !== true) return
	if (key === "textField" && (name === "secret" || name === "copyable"))
		link(bindings, [`textField.${name}`])
	if (key === "toggle" && name === "indeterminate") link(bindings, ["toggle.indeterminate"])
}

// Drawings raise domain values directly. Check them against the tag or extension
// schema before passing them to an Effect UI handler.
const checks = new WeakMap<Schema.Top, ReturnType<typeof Schema.is>>()
const eventCheck = <N>(primitive: Primitive<N>, event: string) => {
	const key = Spec.keyOf("ts:" + primitive.key)
	const schemas: UI.AnyExtension["events"] | undefined =
		primitive.extensionEvents ?? (key && Spec.tags[key].events)
	if (!schemas || !Object.hasOwn(schemas, event)) return undefined
	const schema = schemas[event]
	if (!schema) return undefined
	let check = checks.get(schema)
	if (!check) {
		check = Schema.is(schema)
		checks.set(schema, check)
	}
	return check
}

export type FieldObservation = UI.FocusReceipt & Partial<UI.SelectionRange>
export type FieldCommand<N> = (
	node: N,
	focused: boolean,
	range?: UI.SelectionRange,
) => Effect.Effect<UI.Outcome<FieldObservation>>

export const wrapHost = <N extends object>(
	inner: Renderer.Host<N>,
	html: Html.Host["Service"],
	fieldCommand: FieldCommand<N>,
) => {
	/** Each mounted primitive by its outer node. */
	const live = new Map<N, Primitive<N>>()
	/** Mounted primitives that actually implement `sync()`, so `commit()` doesn't scan every live primitive. */
	const syncable = new Set<Primitive<N>>()
	/** Every primitive this host built, kept across `keepAlive` detach/reattach. */
	const created = new WeakMap<N, Primitive<N>>()
	/** Mounted children by logical parent node, so `setParked()` walks only the removed subtree in O(subtree). */
	const childrenByParent = new WeakMap<N, Set<N>>()
	const parentMap = new WeakMap<N, N>()
	/** A kept subtree can still change while it waits inside its detached container. */
	const parked = new WeakSet<N>()
	/** A primitive's content node, back to its outer node: what `parentOf` reports. */
	const owners = new WeakMap<N, N>()
	const trackChild = (parent: N, child: N) => {
		const previous = parentMap.get(child)
		if (previous !== undefined && previous !== parent) {
			const prevSet = childrenByParent.get(previous)
			if (prevSet !== undefined) {
				prevSet.delete(child)
				if (prevSet.size === 0) childrenByParent.delete(previous)
			}
		}
		parentMap.set(child, parent)
		let set = childrenByParent.get(parent)
		if (set === undefined) {
			set = new Set()
			childrenByParent.set(parent, set)
		}
		set.add(child)
	}
	const untrackChild = (child: N) => {
		const previous = parentMap.get(child)
		if (previous === undefined) return
		parentMap.delete(child)
		const prevSet = childrenByParent.get(previous)
		if (prevSet !== undefined) {
			prevSet.delete(child)
			if (prevSet.size === 0) childrenByParent.delete(previous)
		}
	}
	const after: Array<() => void> = []
	/** Something changed since the last commit: primitives that read others (a field's listbox) look again. */
	let changed = false
	/** Where the pointer last pointed at a row: a row moving under a still pointer is no hover. */
	let pointer: { readonly x: number; readonly y: number } | undefined
	let serial = 0
	const parentOf = (node: N): N | undefined => {
		const parent = inner.parentOf(node)
		return parent === undefined ? undefined : (owners.get(parent) ?? parent)
	}
	const kit: Kit<N> = {
		el: (tag, attrs = {}) => {
			const node = inner.createElement(tag, {})
			for (const [name, value] of Object.entries(attrs))
				if (value !== undefined) inner.setAttr(node, name, value)
			return node
		},
		text: (value) => inner.createText(value),
		setText: (node, value) => inner.setText(node, value),
		attr: (node, name, value) => inner.setAttr(node, name, value),
		prop: (node, name, value) => inner.setProp(node, name, value),
		append: (parent, child, ref) => inner.insertBefore(parent, child, ref),
		remove: (node) => inner.remove(node),
		on: (node, listeners, options = {}) => {
			const handlers: Record<string, string> = {}
			for (const name of Object.keys(listeners)) handlers[name] = name
			inner.setEvents(
				node,
				handlers,
				(event, _handler, payload, onMessage) => listeners[event]?.(payload, onMessage) ?? false,
				options,
			)
		},
		fire: (primitive, event, payload = {}, onMessage) => {
			if (!live.has(primitive.outer)) return false
			const events = primitive.events
			const handler = events?.handlers[event]
			return (
				handler !== undefined &&
				events !== undefined &&
				eventCheck(primitive, event)?.(payload) === true &&
				events.dispatch(event, handler, payload, onMessage)
			)
		},
		later: (node, run) => {
			after.push(() => {
				// The patch may have replaced a tab or parked the entire sheet.
				for (let at: N | undefined = node; at; at = inner.parentOf(at)) {
					if (!created.has(at)) continue
					if (live.has(at)) run()
					return
				}
			})
		},
		html,
		// SAFETY: the host's own nodes, which its `Html.Host` takes as the elements it made.
		element: (node) => node as unknown as globalThis.Element,
		moved: (at) => {
			if (pointer !== undefined && pointer.x === at.x && pointer.y === at.y) return false
			pointer = at
			return true
		},
		id: (prefix) => `${prefix}-${++serial}`,
		ancestors: function* (node) {
			for (let at = parentOf(node); at !== undefined; at = parentOf(at)) yield at
		},
		primitives: () => live.values(),
		primitiveOf: (node) => live.get(node),
	}

	const container = inner.createContainer
	const host: Renderer.Host<N> = {
		...inner,
		createContainer:
			container &&
			(() => {
				const node = container()
				parked.add(node)
				return node
			}),
		createElement: (tag, props) => {
			if (!tag.startsWith("ts:")) return inner.createElement(tag, props)
			// Rune draws its own controls. Reject a required system control before allocating any parts.
			UI.resolvePresentation(tag, props[UI.ANNOTATIONS_PROP], false)
			if (tag === "ts:textField" || tag === "ts:toggle")
				for (const [name, value] of Object.entries(props)) checkProp(tag.slice(3), name, value)
			const primitive = create(kit, tag, props)
			live.set(primitive.outer, primitive)
			if (primitive.sync !== undefined) syncable.add(primitive)
			created.set(primitive.outer, primitive)
			if (primitive.content !== primitive.outer) owners.set(primitive.content, primitive.outer)
			changed = true
			return primitive.outer
		},
		setAttr: (node, name, value, previous) => {
			if (!created.has(node)) inner.setAttr(node, name, value, previous)
		},
		normalizeAttrs: (node, attrs) =>
			created.has(node) || inner.normalizeAttrs === undefined
				? attrs
				: inner.normalizeAttrs(node, attrs),
		setProp: (node, name, value) => {
			const primitive = created.get(node)
			if (primitive === undefined) return inner.setProp(node, name, value)
			checkProp(primitive.key, name, value)
			changed = true
			// Universal Tessera wire props: row key, styling surface, semantic role, and hover group.
			if (name === UI.ANNOTATIONS_PROP) {
				UI.resolvePresentation("ts:" + primitive.key, value, false)
				primitive.annotations?.(value)
			} else if (name === UI.KEY_PROP) {
				primitive.rowKey = typeof value === "string" ? value : undefined
				inner.setAttr(node, "data-ts-key", primitive.rowKey)
			} else if (name === UI.SURFACE_PROP) {
				inner.setAttr(node, "data-ts-surface", typeof value === "string" ? value : undefined)
			} else if (name === UI.ROLE_PROP) {
				inner.setAttr(node, "data-ts-role", typeof value === "string" ? value : undefined)
			} else if (name === UI.HOVER_GROUP_PROP) {
				inner.setAttr(node, "data-ts-hover-group", value === true ? "" : undefined)
			} else primitive.set(name, value)
		},
		insertBefore: (parent, node, ref) => {
			const owner = created.get(parent)
			const slot = created.get(node)?.slot
			if (owner?.key === "select" && slot === "footer") link(bindings, ["select.footer"])
			if (owner?.key === "dialog" && slot === "secondaryActions")
				link(bindings, ["dialog.secondaryActions"])
			changed = true
			setParked(node, parked.has(parent))
			trackChild(parent, node)
			if (owner?.place?.(node, ref, slot)) return
			inner.insertBefore(owner?.content ?? parent, node, ref)
		},
		remove: (node) => {
			changed = true
			setParked(node, true)
			untrackChild(node)
			inner.remove(node)
		},
		parentOf,
		setEvents: (node, handlers: Handlers, dispatch, options) => {
			const primitive = created.get(node)
			if (primitive === undefined) return inner.setEvents(node, handlers, dispatch, options)
			if (primitive.key === "tabBar" && handlers.move !== undefined) link(bindings, ["tabBar.move"])
			// The primitive raises its events itself, from the listeners it put on its parts.
			primitive.events = { handlers, dispatch }
		},
		commit: () => {
			if (changed) {
				changed = false
				// Establish option roles before a combobox reads its active descendant.
				// A checked command can stay pending beyond this first frame.
				for (const primitive of syncable) if (primitive.key === "item") primitive.sync?.()
				for (const primitive of syncable) if (primitive.key !== "item") primitive.sync?.()
			}
			const runs = after.splice(0)
			inner.commit?.()
			for (const run of runs) run()
		},
		// A host that shows any vocabulary still does; another shows Tessera's too.
		elements: inner.elements === "any" ? "any" : [UI.name, ...inner.elements],
	}

	// Moving into a keepAlive container uses insertBefore without a preceding remove.
	// Restore only the descendants still present when the subtree returns.
	const setParked = (node: N, away: boolean) => {
		if (parked.has(node) === away) return
		const stack = [node]
		while (stack.length > 0) {
			const current = stack.pop()
			if (current === undefined) continue
			if (away) parked.add(current)
			else parked.delete(current)
			const primitive = created.get(current)
			if (primitive !== undefined) {
				if (away) {
					live.delete(current)
					syncable.delete(primitive)
					primitive.dispose?.()
				} else {
					live.set(current, primitive)
					if (primitive.sync !== undefined) syncable.add(primitive)
				}
			}
			const kids = childrenByParent.get(current)
			if (kids !== undefined) for (const kid of kids) stack.push(kid)
		}
	}

	/** The part a command acts on: a control's input, else the element itself. */
	const target = (node: UI.HostNode) => {
		// SAFETY: `Renderer.Refs` holds this host's nodes; a `ts:*` element's is its primitive's outer node.
		const own = node as N
		return kit.element(created.get(own)?.focus ?? own)
	}
	const field = (node: UI.HostNode, focused: boolean, range?: UI.SelectionRange) =>
		Effect.suspend((): Effect.Effect<UI.Outcome<FieldObservation>> => {
			// SAFETY: as in `target`. A parked field still exists but must not take the keyboard.
			const part = live.get(node as N)?.focus
			if (part === undefined) return Effect.succeed({ kind: "refused", reason: "missing field" })
			if (range && !UI.validRange(range))
				return Effect.succeed({ kind: "refused", reason: "invalid range" })
			return fieldCommand(part, focused, range)
		})
	const commands: UI.Host["Service"] = {
		focusChecked: (node, focused) =>
			Effect.map(field(node, focused), (result): UI.Outcome<UI.FocusReceipt> => {
				if (result.kind !== "applied") return result
				return result.observed.focused === focused
					? { kind: "applied", observed: { focused } }
					: { kind: "refused", reason: "focus did not change" }
			}),
		selectChecked: (node, range) =>
			Effect.map(field(node, true, range), (result): UI.Outcome<UI.SelectionReceipt> => {
				if (result.kind !== "applied") return result
				const { focused, start, end } = result.observed
				return focused && start === range.start && end === range.end
					? { kind: "applied", observed: { focused, start, end } }
					: { kind: "refused", reason: "selection did not match" }
			}),
		focus: (node) => Effect.sync(() => html.focus(target(node), { preventScroll: false })),
		blur: (node) => Effect.sync(() => html.blur(target(node))),
		scrollTo: (node, to) =>
			Effect.sync(() => {
				// SAFETY: as in `target`.
				const primitive = live.get(node as N)
				if (primitive?.scrollTo !== undefined) primitive.scrollTo(to)
			}),
		measure: (node) => Effect.sync(() => html.measure(target(node))),
		select: (node, { start, end }) =>
			Effect.sync(() => {
				const field = target(node)
				html.focus(field, { preventScroll: false })
				html.select(field, { start, end })
			}),
	}
	return { host, commands }
}

export type { Listener }
