import type { Extension, Tab } from "@bark/protocol"
import type { PageContext } from "./document.ts"

export function glyph(color: string, path: string) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${color}"/><path d="${path}" fill="none" stroke="white" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>`
	return "data:image/svg+xml," + encodeURIComponent(svg)
}
export const gallery = [
	{
		id: "keepsake",
		name: "Keepsake",
		icon: glyph("#e46445", "M10 25V7h12v18l-6-4Z"),
		description: "Save the current page to your reading list. Click again to remove it.",
	},
	{
		id: "ink",
		name: "Newsprint",
		icon: glyph("#343341", "M7 23h18M10 19l6-12 6 12M12 16h8"),
		description: "Turn any site into black and white. Remembers which sites you pick.",
	},
	{
		id: "pixie",
		name: "Stardust",
		icon: glyph("#8158d8", "M14 6q0 11 11 11-11 0-11 10 0-10-10-10 10 0 10-11M24 5v6M21 8h6"),
		description: "Leave a little trail of starlight behind your pointer on this site.",
	},
	{
		id: "headphones",
		name: "Radio dial",
		icon: glyph("#178d7b", "M6 22v-6a10 10 0 0 1 20 0v6M6 17h5v8H6zM26 17h-5v8h5z"),
		description: "Open a tiny synthesizer from the toolbar. Try making your own Lisbon soundtrack.",
	},
]

/** Only bundled actions can run, with state belonging to one profile. */
export function extensionHost() {
	const installed = new Map<string, Extension>()
	const enabled = new Map<string, Set<string>>()
	const saved = new Map<string, Pick<Tab, "url" | "title">>()
	const install = (id: string) => {
		const spec = gallery.find((e) => e.id === id)
		if (!spec || installed.has(id)) return
		installed.set(id, { id, name: spec.name, icon: spec.icon, version: "1.0", pinned: false })
		enabled.set(id, new Set())
	}
	for (const { id } of gallery.slice(0, 3)) install(id)
	const isOn = (id: string, url: string) =>
		id === "keepsake" ? saved.has(url) : !!url && enabled.get(id)?.has(new URL(url).origin)
	return {
		install,
		saved: () => Array.from(saved.values()).reverse(),
		remove(id: string) {
			installed.delete(id)
			enabled.delete(id)
			if (id === "keepsake") saved.clear()
		},
		pin(id: string) {
			const ext = installed.get(id)
			if (ext) installed.set(id, { ...ext, pinned: !ext.pinned })
		},
		list(url: string) {
			return Array.from(installed.values(), (ext) =>
				isOn(ext.id, url) ? { ...ext, badge: { text: "✓", color: "#17976a" } } : ext,
			)
		},
		run(id: string, tab: Tab, open: (input: string) => void, notify: (message: string) => void) {
			const ext = installed.get(id)
			if (!ext) return
			if (id === "headphones") return open("radio")
			const { url, title } = tab
			if (id === "keepsake") {
				if (saved.delete(url)) return notify("Removed from Reading List")
				saved.set(url, { url, title })
				return notify("Saved to library.example")
			}
			const sites = enabled.get(id)
			if (!sites) return
			const { origin } = new URL(url)
			if (!sites.delete(origin)) sites.add(origin)
			notify(ext.name + (sites.has(origin) ? " on" : " off"))
		},
	}
}

/** Reattach enabled content effects on navigation and detach on document disposal. */
export function applyExtensions(ctx: PageContext) {
	const { body, signal } = ctx
	for (const ext of ctx.extensions) {
		if (!ext.badge) continue
		if (ext.id === "ink") body.classList.add("newsprint")
		if (ext.id === "pixie" && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
			let last = 0
			body.addEventListener(
				"pointermove",
				(e) => {
					if (e.timeStamp - last < 40) return
					last = e.timeStamp
					const spark = document.createElement("span")
					const rect = body.getBoundingClientRect()
					const scale = rect.width / body.offsetWidth
					spark.textContent = "✦"
					spark.className = "stardust"
					spark.setAttribute("aria-hidden", "true")
					spark.style.left = (e.clientX - rect.left) / scale + "px"
					spark.style.top = (e.clientY - rect.top) / scale + "px"
					body.append(spark)
					spark.onanimationend = () => spark.remove()
				},
				{ signal },
			)
		}
	}
}
