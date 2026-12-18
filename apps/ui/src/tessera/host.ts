/**
 * Tessera on Bark's hosts. `wrapHost` wraps an HTML host (Rune's, or Effect UI's test host) so each `ts:*`
 * element gets the parts its primitive builds (`primitives.ts`), as Tessera's web host wraps the DOM; every
 * other element passes through. `Tessera.Host`'s commands act on the part a command means (a field's input)
 * through `Html.Host`, so one renderer serves the native window and the play tests alike.
 */
import { Renderer, type View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { UI } from "@mapletechlabs/tessera"
import { Effect } from "effect"
import { create, type Kit, type Listener, type Primitive } from "./primitives.ts"

type Handlers = Readonly<Record<string, View.Handler<unknown, any>>>

export const wrapHost = <N extends object>(inner: Renderer.Host<N>, html: Html.Host["Service"]) => {
	/** Each mounted primitive by its outer node. */
	const live = new Map<N, Primitive<N>>()
	/** Every primitive this host built, kept across `keepAlive` detach/reattach. */
	const created = new WeakMap<N, Primitive<N>>()
	/** Children of a detached subtree, to restore into `live` when `keepAlive` puts it back. */
	const parked = new WeakMap<N, ReadonlyArray<Primitive<N>>>()
	/** A primitive's content node, back to its outer node: what `parentOf` reports. */
	const owners = new WeakMap<N, N>()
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
			const events = primitive.events
			const handler = events?.handlers[event]
			return (
				handler !== undefined &&
				events !== undefined &&
				events.dispatch(event, handler, payload, onMessage)
			)
		},
		later: (run) => {
			after.push(run)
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

	const host: Renderer.Host<N> = {
		...inner,
		createElement: (tag, props) => {
			const primitive = tag.startsWith("ts:") ? create(kit, tag, props) : undefined
			if (primitive === undefined) return inner.createElement(tag, props)
			live.set(primitive.outer, primitive)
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
			changed = true
			// `key`: every keyed `ts:*` element's row key, for `scrollTo({ key })`.
			if (name === UI.KEY_PROP) {
				primitive.rowKey = typeof value === "string" ? value : undefined
				inner.setAttr(node, "data-ts-key", primitive.rowKey)
			} else primitive.set(name, value)
		},
		insertBefore: (parent, node, ref) => {
			changed = true
			restore(node)
			const owner = created.get(parent)
			if (owner?.place?.(node, ref, created.get(node)?.slot)) return
			inner.insertBefore(owner?.content ?? parent, node, ref)
		},
		remove: (node) => {
			changed = true
			release(node)
			inner.remove(node)
		},
		parentOf,
		setEvents: (node, handlers: Handlers, dispatch, options) => {
			const primitive = created.get(node)
			if (primitive === undefined) return inner.setEvents(node, handlers, dispatch, options)
			// The primitive raises its events itself, from the listeners it put on its parts.
			primitive.events = { handlers, dispatch }
		},
		commit: () => {
			if (changed) {
				changed = false
				for (const primitive of live.values()) primitive.sync?.()
			}
			const runs = after.splice(0)
			inner.commit?.()
			for (const run of runs) run()
		},
		// A host that shows any vocabulary still does; another shows Tessera's too.
		elements: inner.elements === "any" ? "any" : [UI.name, ...inner.elements],
	}

	/** Before a subtree leaves: take its primitives out of `live`, remembering them in case `keepAlive` puts it back. */
	const release = (node: N) => {
		const saved: Array<Primitive<N>> = []
		const primitive = live.get(node)
		if (primitive !== undefined) {
			live.delete(node)
			saved.push(primitive)
			primitive.dispose?.()
		}
		for (const each of [...live.values()]) {
			for (const above of kit.ancestors(each.outer))
				if (above === node) {
					live.delete(each.outer)
					saved.push(each)
					each.dispose?.()
					break
				}
		}
		if (saved.length > 0) parked.set(node, saved)
	}

	const restore = (node: N) => {
		const saved = parked.get(node)
		if (saved !== undefined) {
			parked.delete(node)
			for (const each of saved) live.set(each.outer, each)
		} else {
			const own = created.get(node)
			if (own !== undefined) live.set(own.outer, own)
		}
	}

	/** The part a command acts on: a control's input, else the element itself. */
	const target = (node: UI.HostNode) => {
		// SAFETY: `Renderer.Refs` holds this host's nodes; a `ts:*` element's is its primitive's outer node.
		const own = node as N
		return kit.element(created.get(own)?.focus ?? own)
	}
	const commands: UI.Host["Service"] = {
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
