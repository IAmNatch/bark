import type { BrowserState, ShellCommand, Tab } from "@bark/protocol"
import { siteOf, type Site } from "./catalog.ts"
import type { LocalSession } from "./engine.ts"
import { applyExtensions } from "./extensions.ts"
import { element, type PageContext } from "./document.ts"
import { trip } from "./sites/trip.ts"
import { studio } from "./sites/studio.ts"
import { workspaces } from "./sites/workspaces.ts"
import { directory } from "./sites/directory.ts"
import { dog } from "./sites/dog.ts"
import { space } from "./sites/space.ts"
import { radio } from "./sites/radio.ts"

const renderers = {
	mail: workspaces,
	calendar: workspaces,
	sheets: workspaces,
	journal: workspaces,
	notes: trip,
	flights: trip,
	rooms: trip,
	weather: trip,
	figma: studio,
	roadmap: studio,
	pulls: studio,
	search: directory,
	history: directory,
	library: directory,
	extensions: directory,
	dog,
	radio,
	space,
} satisfies Record<Site, (ctx: PageContext) => void>

/** The document view is separate from Rune's browser chrome. Keep its scroll with each history
 * entry and its data with the owning profile. A new document retires its previous listeners. */
export function documents(
	view: HTMLElement,
	send: (command: ShellCommand) => void,
	notice: (text: string) => void,
) {
	const scroll = new WeakMap<object, number>()
	const found = new Set<string>()
	const findings = new Map<string, HTMLElement>()
	let dispose: (() => void) | undefined
	let previous = ""
	let zoom = "1"
	const show = (session: LocalSession, state: BrowserState, tab: Tab | undefined, force = false) => {
		const entry = tab && session.pages.get(tab.id)?.entry()
		if (!force) zoom = String((state.site?.zoom ?? 100) / 100)
		const site = tab && siteOf(tab.url)
		const key = JSON.stringify([
			tab?.id,
			tab?.url,
			state.extensions.map((ext) => [ext.id, ext.pinned, ext.badge?.text]),
			site === "radio" && state.site?.muted,
			site === "history" && session.visits(),
		])
		if (!force && previous === key) {
			if (view.firstElementChild instanceof HTMLElement) view.firstElementChild.style.zoom = zoom
			return
		}
		previous = key
		dispose?.()
		dispose = undefined
		findings.clear()
		if (!entry || !tab || !site) {
			view.replaceChildren()
			return
		}
		const controller = new AbortController()
		const { signal } = controller
		dispose = () => {
			scroll.set(entry, view.scrollTop)
			controller.abort()
		}
		const body = element("article", "document")
		const url = new URL(tab.url)
		const ctx: PageContext = {
			body,
			url,
			signal,
			site,
			notice,
			extensions: state.extensions,
			muted: state.site?.muted ?? false,
			history: session.visits(),
			saved: session.extensions.saved(),
			send,
			state: (key, initial) => session.state(url.origin, key, initial),
			navigate: (input) =>
				send({
					_tag: "NavigateTab",
					id: tab.id,
					input: /^[/?#]/.test(input) ? new URL(input, url).href : input,
				}),
			open: (input) => send({ _tag: "OpenTab", input }),
			refresh: () => {
				if (!signal.aborted) show(session, state, tab, true)
			},
			finding: (key, button) => {
				findings.set(key, button)
				button.hidden = !found.has(key)
			},
		}
		renderers[site](ctx)
		applyExtensions(ctx)
		for (const [i, child] of Array.from(body.children).entries())
			child.setAttribute("data-zap", String(i))
		body.style.zoom = zoom
		view.replaceChildren(body)
		view.scrollTop = scroll.get(entry) ?? 0
	}
	return {
		show,
		close: () => dispose?.(),
		reveal(key: string) {
			found.add(key)
			const button = findings.get(key)
			if (button) button.hidden = false
		},
	}
}
