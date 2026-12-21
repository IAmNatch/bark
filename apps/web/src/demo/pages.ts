import type { Tab } from "@bark/protocol"
import { address, sites, siteOf, type Site } from "./shell.ts"

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
	const el = document.createElement(tag)
	el.className = className
	if (text !== undefined) el.textContent = text
	return el
}

function button(label: string, run: () => void) {
	const el = element("button", "", label)
	el.type = "button"
	el.onclick = run
	return el
}

const pages = {
	flights: [
		"Berlin to Lisbon",
		"Thursday, April 8 · 2 travelers",
		"07:10 – 09:55    ·    Nonstop    ·    €148",
		"08:30 – 11:15    ·    Nonstop    ·    €172",
		"13:45 – 16:30    ·    Nonstop    ·    €125",
	],
	rooms: [
		"Stays near Alfama",
		"April 8 – 12 · 2 guests",
		"Casa do Sol    ·    6 min walk    ·    €145 / night",
		"Terraço Azul    ·    9 min walk    ·    €168 / night",
		"Jardim House    ·    15 min walk    ·    €119 / night",
	],
	weather: [
		"Lisbon, Portugal",
		"April 8 – 12 · Packing list",
		"Light jacket for the evenings",
		"Walking shoes for the hills",
		"Small umbrella for Friday",
	],
	mail: [
		"Inbox",
		"3 messages",
		"Ana    ·    Dinner by the river?",
		"Studio    ·    New designs for review",
		"João    ·    A few places in Alfama",
	],
	calendar: [
		"April",
		"This week",
		"Thu 8    ·    Fly to Lisbon",
		"Fri 9    ·    Tile museum",
		"Sat 10    ·    Dinner with Ana",
	],
	figma: ["Trip journal", "Design review", "Cover and typography", "Color studies", "Map of Lisbon"],
	sheets: [
		"Trip budget",
		"Estimates for two",
		"Flights    ·    €296",
		"Accommodation    ·    €580",
		"Meals and transit    ·    €320",
	],
	journal: [
		"Travel journal",
		"Places to write about",
		"Tram 28 through the old town",
		"The view from Graça",
		"An afternoon in Belém",
	],
	roadmap: [
		"Roadmap",
		"Spring release",
		"Refine the sidebar",
		"Test the command bar",
		"Launch the interactive demo",
	],
	pulls: [
		"Pull requests",
		"Ready for review",
		"Remember the active space    #42",
		"Add a new theme    #43",
		"Polish tab groups    #44",
	],
} satisfies Record<Exclude<Site, "notes">, readonly [string, string, ...string[]]>

const tasks = [
	["Flights that land before noon", "flights", "09:55 arrival · €148 each"],
	["A room near Alfama, under €180 a night", "rooms", "Casa do Sol · €145 a night"],
	["What to pack for the weather", "weather", "A light jacket and an umbrella"],
] as const

/** Keep the visitor's checklist independent of the simulated agent's findings. */
export function documents(navigate: (url: string) => void) {
	const checked = new Map<string, Set<string>>()
	let selected = new Set<string>()
	const findings = new Map<string, HTMLElement>()
	const link = (site: Site, label: string) => button(label, () => navigate(address(site)))
	const check = (key: string, label: string) => {
		const row = element("label", "task")
		const input = element("input", "")
		input.type = "checkbox"
		input.checked = selected.has(key)
		input.onchange = () => (input.checked ? selected.add(key) : selected.delete(key))
		row.append(input, label)
		return row
	}
	const art = () => {
		const colors = element("div", "colors")
		for (const [, site] of tasks) {
			const tile = link(site, "")
			tile.setAttribute("aria-label", sites[site])
			tile.title = sites[site]
			colors.append(tile)
		}
		return colors
	}
	const show = (page: Tab, profile: string) => {
		const key = profile + ":" + page.url
		selected = checked.get(key) ?? new Set()
		checked.set(key, selected)
		const site = siteOf(page.url)
		const body = element("article", "document")
		findings.clear()
		if (site === "notes") {
			body.append(
				element("p", "section", "Trips"),
				element("h2", "", sites.notes),
				element(
					"p",
					"intro",
					"Four days, two of us. A flight that lands before noon, and somewhere to stay within a walk of Alfama.",
				),
				art(),
			)
			for (const [label, key, result] of tasks) {
				const finding = link(key, result)
				finding.className = "finding"
				finding.hidden = true
				findings.set(key, finding)
				body.append(check(key, label), finding)
			}
		} else if (site) {
			const [title, subtitle, ...items] = pages[site]
			body.append(
				element("p", "section", sites[site]),
				element("h2", "", title),
				element("p", "intro", subtitle),
			)
			if (site === "figma") body.append(art())
			items.forEach((text, i) => body.append(check(site + i, text)))
			body.append(link("notes", "Open Lisbon trip notes →"))
		} else {
			body.append(element("p", "section", "Search demo pages"), element("h2", "", page.title))
			const all = Object.keys(sites) as Site[]
			const hits = all.filter((key) =>
				(key + " " + sites[key]).toLowerCase().includes(page.title.toLowerCase()),
			)
			if (!hits.length)
				body.append(
					element(
						"p",
						"intro",
						"No matching demo pages. Try one of these, or download Bark to browse the web.",
					),
				)
			for (const key of hits.length ? hits : all) body.append(link(key, sites[key]))
		}
		for (const [i, child] of Array.from(body.children).entries())
			child.setAttribute("data-zap", String(i))
		return body
	}
	return {
		show,
		clear: (profile: string, url: string) => checked.delete(profile + ":" + url),
		reveal: (key: string) => {
			const finding = findings.get(key)
			if (finding) finding.hidden = false
		},
	}
}
