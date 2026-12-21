import { address, sites, siteKeys, siteOf, type Site } from "../catalog.ts"
import { button, element as el, type PageContext } from "../document.ts"
import { gallery } from "../extensions.ts"
import { favicon } from "../icons.ts"

const descriptions = {
	notes: "Start in Lisbon. Ride the tram, plan your trip and collect your travel picks.",
	flights: "Compare departures from Berlin to Lisbon and save your seat.",
	rooms: "Look through the windows of three guest houses near Alfama.",
	weather: "Five days in Portugal. Check the forecast and make a packing list.",
	mail: "A message from Ana about dinner, news from João and a design review.",
	calendar: "Plan your April itinerary and add an event.",
	figma: "Design a travel poster with your own title and palette.",
	sheets: "A live travel budget for two, connected to your flights and hotel.",
	journal: "Write a travel diary. Someone with four paws has one too.",
	roadmap: "Move tickets across the studio’s spring release board.",
	pulls: "Read diffs, leave a comment and merge a pull request.",
	history: "Return to the pages you visited in this space.",
	library: "The pages you saved with Keepsake.",
	extensions: "Personalize Bark with four local extensions.",
	dog: "Pingo’s favorite spot to play fetch. Bring treats.",
	space: "Connect the stars over Lisbon and uncover a hidden constellation.",
	radio: "Make a beat on an eight-step synthesizer in Lisbon.",
	search: "Explore Bark’s local web.",
} satisfies Record<Site, string>
const tags = {
	flights: "airplane airport tickets booking",
	search: "google duckduckgo",
	history: "visits local",
	notes: "notion tram 28 portugal",
	rooms: "airbnb hotel stay alojamiento Lisbon",
	mail: "gmail email inbox",
	calendar: "dates events schedule",
	pulls: "github code pr branches",
	roadmap: "linear issues tasks",
	sheets: "money finance google spreadsheet",
	figma: "art studio graphics",
	weather: "rain sun temperature",
	space: "nasa constellations astronomy sky night",
	radio: "music spotify sound synth",
	dog: "puppy woof animal dog pingo",
	extensions: "addon store plugin install",
	journal: "notes day one writing",
	library: "bookmarks reading list",
} satisfies Record<Site, string>
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
function search(query: string) {
	const terms = fold(query)
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean)
	return siteKeys
		.filter((site) => site !== "search" && (terms.length || !["dog", "radio", "space"].includes(site)))
		.map((site) => {
			const name = fold(site + " " + sites[site])
			const more = fold(descriptions[site] + " " + tags[site])
			const score = terms.reduce(
				(n, term) => n + (name.includes(term) ? 3 : more.includes(term) ? 2 : 0),
				0,
			)
			return { site, score }
		})
		.filter(({ score }) => !terms.length || score)
		.sort((a, b) => b.score - a.score)
		.map((hit) => hit.site)
}

function icon(src: string) {
	const img = el("img")
	img.src = src
	img.alt = ""
	return img
}
const tabs = [
	["search", "Scout"],
	["extensions", "Extensions"],
	["library", "Reading list"],
	["history", "History"],
] as const
export function directory(ctx: PageContext) {
	const { body, site, navigate, open, send, url } = ctx
	body.classList.add("directory")
	const nav = el("nav")
	tabs.forEach(([key, label]) => {
		const b = button(label, () => navigate(key))
		if (key === site) b.setAttribute("aria-current", "page")
		nav.append(b)
	})
	body.append(nav)
	const row = (address: string, title: string, detail: string, remove?: () => void) => {
		const line = el("section", "sc-row")
		const result = button("", () => navigate(address), "sc-result")
		const label = el("span")
		label.append(
			el("small", "", address.replace(/^https:\/\//, "")),
			el("strong", "", title),
			el("span", "", detail),
		)
		result.append(icon(favicon(siteOf(address), false)), label)
		const next = button("↗", () => open(address), "sc-open")
		next.title = next.ariaLabel = "Open " + title + " in a new tab"
		line.append(result, next)
		if (remove) {
			const del = button("×", remove, "sc-open")
			del.title = del.ariaLabel = "Forget " + title
			line.append(del)
		}
		body.append(line)
	}
	if (site === "search") {
		const query = url.searchParams.get("q") ?? ""
		const form = el("form")
		const input = el("input")
		input.type = "search"
		input.value = query
		input.ariaLabel = input.placeholder = "Search the demo web"
		form.onsubmit = (e) => {
			e.preventDefault()
			const text = input.value.trim()
			navigate(siteOf(text) ? text : text ? "?q=" + encodeURIComponent(text) : "/")
		}
		const submit = el("button", "", "Search")
		form.append(input, submit)
		const results = search(query)
		body.append(
			form,
			el(
				"p",
				"sc-hint",
				results.length
					? "Local demo sites only. Try “music”, “stars” or “puppy”."
					: "No local matches. Explore these demo sites instead.",
			),
		)
		for (const key of results.length ? results : search(""))
			row(address(key), sites[key], descriptions[key])
		return
	}
	body.append(el("h2", "", sites[site]))
	if (site === "extensions") {
		body.append(
			el(
				"p",
				"sc-hint",
				"These extensions run in this demo space. Pin one to the toolbar or run it from Site Controls.",
			),
		)
		for (const spec of gallery) {
			const item = el("section", "sc-add")
			const installed = ctx.extensions.find((e) => e.id === spec.id)
			const info = el("div")
			info.append(el("strong", "", spec.name), el("p", "", spec.description))
			const actions = el("div")
			const id = spec.id
			if (installed)
				actions.append(
					button(installed.pinned ? "Unpin" : "Pin", () =>
						send({ _tag: "ToggleExtensionPinned", id }),
					),
				)
			actions.append(
				button(
					installed ? "Remove" : "Add",
					() => send({ _tag: installed ? "UninstallExtension" : "InstallExtension", id }),
					installed ? "" : "sc-primary",
				),
			)
			item.append(icon(spec.icon), info, actions)
			body.append(item)
		}
	} else if (site === "library") {
		if (!ctx.saved.length)
			body.append(
				el("p", "sc-hint", "Run Keepsake in Site Controls on a page you like. It will appear here."),
			)
		for (const entry of ctx.saved) row(entry.url, entry.title, "Saved with Keepsake")
	} else {
		if (!ctx.history.length)
			body.append(el("p", "sc-hint", "Pages you visit in this space will appear here."))
		for (const entry of ctx.history)
			row(
				entry.url,
				entry.title,
				new Date(entry.lastVisit).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
				() => send({ _tag: "DeleteHistoryEntry", url: entry.url }),
			)
	}
}
