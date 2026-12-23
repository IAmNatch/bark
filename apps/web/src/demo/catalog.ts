/** All addresses are resolved locally. Familiar hostnames are shortcuts into the sample web. */
export const sites = {
	mail: "Mail",
	calendar: "Calendar",
	figma: "Figma",
	sheets: "Sheets",
	journal: "Journal",
	roadmap: "Roadmap",
	pulls: "Pull requests",
	flights: "Flights to Lisbon",
	rooms: "Rooms near Alfama",
	weather: "Weather in April",
	notes: "Lisbon in April",
	search: "Scout",
	extensions: "Extension Gallery",
	library: "Reading List",
	history: "History",
	dog: "Pingo’s park",
	radio: "Rádio Alfama",
	space: "Stars over Lisbon",
}
export type Site = keyof typeof sites
export const address = (site: Site) => `https://${site}.example`
export const siteKeys = Object.keys(sites) as Site[]
const aliases = new Map<string, Site>([
	["tram28", "notes"],
	["lisbon.example", "notes"],
	["gmail.com", "mail"],
	["mail.google.com", "mail"],
	["calendar.google.com", "calendar"],
	["sheets.google.com", "sheets"],
	["figma.com", "figma"],
	["github.com", "pulls"],
	["linear.app", "roadmap"],
	["notion.so", "notes"],
	["airbnb.com", "rooms"],
	["flights.google.com", "flights"],
	["weather.com", "weather"],
	["chromewebstore.google.com", "extensions"],
	["google.com", "search"],
	["duckduckgo.com", "search"],
	["bark://extensions", "extensions"],
	["bark://history", "history"],
	["bark://newtab", "search"],
	["bark://library", "library"],
	["bark://pingo", "dog"],
	["woof", "dog"],
	["pingo", "dog"],
	["dog.com", "dog"],
	["dogs.com", "dog"],
	["bark.com", "dog"],
	["nasa.gov", "space"],
	["stars", "space"],
	["spotify.com", "radio"],
	["open.spotify.com", "radio"],
])
export const siteOf = (input: string) => {
	const key = input
		.trim()
		.toLowerCase()
		.replace(/^https?:\/\//, "")
		.replace(/^www\./, "")
		.replace(/\/$/, "")
	const host = key.split(/[/?#]/, 1)[0] ?? ""
	return (
		aliases.get(key) ??
		aliases.get(host) ??
		siteKeys.find(
			(site) => host === site || host === site + ".example" || key === sites[site].toLowerCase(),
		)
	)
}
export function resolve(input: string) {
	const raw = input.trim()
	const site = siteOf(raw)
	if (!site) {
		const url = new URL(address("search"))
		if (raw) url.searchParams.set("q", raw)
		return { url: raw ? url.href : url.origin, title: raw || sites.search }
	}
	const url = new URL(address(site))
	if (/^(?:https?:\/\/)?(?:tram28|lisbon\.example)\/?$/i.test(raw)) url.pathname = "/night"
	if (!/^bark:/i.test(raw)) {
		// Copy only the route. An entered authority, scheme or credential can never leave the demo.
		const parts = URL.parse(/^https?:\/\//i.test(raw) ? raw : "https://" + raw)
		if (
			parts &&
			(parts.hostname.replace(/^www\./, "") === site + ".example" || parts.hostname === site)
		) {
			url.pathname = parts.pathname
			url.search = parts.search
			url.hash = parts.hash
		} else if (parts && site === "search") url.search = parts.search
	}
	return {
		url: url.href === url.origin + "/" ? url.origin : url.href,
		title: site === "search" ? url.searchParams.get("q") || sites.search : sites[site],
	}
}
