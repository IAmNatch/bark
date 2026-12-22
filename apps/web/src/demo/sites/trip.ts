import { button, element, type PageContext } from "../document.ts"

// A little paper theatre of the Tagus. The drawing is all local geometry, including the
// repeated rows of shutters. Only fixed illustration data goes into the SVG.
const row = (n: number, draw: (i: number) => string) => Array.from({ length: n }, (_, i) => draw(i)).join("")
function houses(x: number, y: number, size: number, slope: number, count: number) {
	const paint = ["#fee6ba", "#f79a60", "#fef1d0", "#a4c4ae", "#ffd28a", "#f2ae93"]
	return `<g transform="translate(${x} ${y}) scale(${size})">${row(
		count,
		(i) => `
		<g transform="translate(${i * 43} ${i * slope - ((i * 23) % 29)})">
			<path fill="${paint[i % paint.length]}" d="M0 0h44v116H0z"/>
			<path fill="#813939" opacity=".45" d="M0 0h14v116H0z"/>
			<path fill="#d75a32" d="M-2 0L8 -10H36L46 0Z"/>
			<path fill="#953e2b" d="M-2 0L8 -10L14 0Z"/>
			<path fill="#fff5c8" d="M28 -7v-9h4v9z"/>
			<path fill="var(--shutters)" d="${row(5, (j) => `M4 ${6 + j * 19}h4v9H4z m17 0h5v11h-5z m11 0h5v11h-5z`)}"/>
		</g>`,
	)}
	</g>`
}

const panorama = `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" viewBox="0 0 800 228">
	<defs>
		<linearGradient id="tagusSky" gradientUnits="userSpaceOnUse" x2="0" y2="132">
			<stop stop-color="var(--sky)"/><stop offset="1" stop-color="var(--horizon)"/>
		</linearGradient>
		<linearGradient id="tagusRiver" x2="0" y2="1">
			<stop stop-color="var(--bay)"/><stop offset="1" stop-color="var(--deep)"/>
		</linearGradient>
	</defs>
	<path fill="url(#tagusSky)" d="M0 0h800v132H0z"/>
	<circle cx="542" cy="67" r="44" fill="#fff2b6"/>
	<circle class="trip-lunar" cx="523" cy="52" r="38" fill="url(#tagusSky)"/>
	<path class="trip-lunar" stroke="#fff9d8" stroke-linecap="round" stroke-width="2.2" d="${row(46, (i) => `M${(i * 131) % 800} ${(i * i * 13) % 97}h.5`)}"/>
	<path class="trip-sunlit" fill="#ffefcf" opacity=".75" d="M0 45h66l50 6H0z M206 34h94l79 5H238zm194 39h93l58 6H409z M584 43h164l-73 7h-112z"/>
	<path fill="none" stroke="#3b3546" stroke-width="2" d="M285 57q7 0 11 5q2-6 10-7m34-15q5 0 7 3q2-4 8-4m-31 13q6 0 9 5q3-5 9-5"/>
	<path fill="var(--hills)" d="M0 90Q126 58 207 89T476 98Q528 107 594 86T800 86V148H0Z"/>
	<path fill="var(--deep)" d="M0 91Q203 60 337 106T602 109Q694 88 800 76V147H0Z"/>
	<path fill="url(#tagusRiver)" d="M0 122h800v106H0z"/>
	<path fill="none" stroke="#fff3c6" stroke-width="2" opacity=".72" d="M499 125h78m-55 5h74m-117 4h78m-40 7h49m-36 5h46m-82 7h38m-122-19h32m53 24h76m-53 10h29m84-35h47m-74 9h20"/>
	<g fill="none" stroke="#a84337">
		<path stroke-width="4" d="M250 106H789M439 71v54m185-72v73"/>
		<path stroke-width="1.8" d="M269 96Q392 115 439 71Q541 138 624 53Q684 111 779 92"/>
		<path d="M411 89v17m14-25v25m28-27v27m14-19v19m14-13v13m14-8v8m14-4v4m59-11v11m14-18v18m14-27v27m14-40v40m28-41v41m14-32v32m14-25v25m14-18v18"/>
	</g>
	<g class="trip-boat" transform="translate(155 -8)">
		<path fill="#fff4d8" d="M415 125v27h-17zm2 6 10 20h-10z"/><path fill="#ae4430" d="M394 154h36l-6 5h-24z"/>
	</g>
	<g class="trip-town">
		${houses(89, 121, 0.58, 5, 12)}
		<path fill="#375852" d="M0 102Q260 116 425 196H0z"/>
		<path fill="#fff0c8" d="M144 131V69h78v63zM165 69V51h36v18zM237 136V72h16v64z"/>
		<path fill="#b47259" d="M144 69h21v64h-21zM165 51h9v18h-9zM237 72h6v64h-6z"/>
		<path fill="#344e53" d="M139 71l23-9h42l23 9zM161 51q1-17 19-25v-8h6v8q16 8 19 25zM233 72l12-22 12 22z"/>
		<path fill="#638e83" d="M179 51q2-17 5-24 13 10 14 24zM246 54l2 18h6z"/>
		<path fill="var(--shutters)" d="M177 92v-9a4 4 0 018 0v9zm19 0v-9a4 4 0 018 0v9z"/>
		${houses(-6, 90, 1, 7, 9)}
		${houses(59, 154, 1.45, 6, 6)}
		${houses(573, 174, 1, -7, 7)}
	</g>
	<path fill="#293f42" d="M0 79Q95 213 420 203L800 164V228H0Z"/>
	<g transform="rotate(-6 405 206)">
		<path fill="#d48550" d="M180 206h572v38H180z"/>
		<path stroke="#ffd393" stroke-width="2" d="M180 211h549m-549 7h567"/>
		<path stroke="#292834" stroke-width="2.5" d="M124 92h664"/>
		<g class="trip-tram">
			<path fill="#232734" d="M425 190h123v13H425zM442 139l-49-47h6l50 47z"/>
			<path fill="#fcb31c" d="M422 140q65-12 127 0v58H422z"/>
			<path fill="#fff1c6" d="M422 140h127v38H422z"/>
			<path fill="#be5418" d="M422 142h26v56h-26z"/>
			<path stroke="#292834" stroke-width="5" d="M417 140h137m-92-7h69"/>
			<path fill="#1e3d48" d="M426 146h17v26h-17z ${row(7, (i) => `M${451 + 14 * i} 146h11v26h-11z`)}"/>
			<path fill="#88b8af" d="${row(7, (i) => `M${451 + 14 * i} 146h11v5l-11 13z`)}"/>
			<circle cx="434" cy="186" r="5" fill="#fff9da"/>
			<text x="498" y="192" fill="#352420" text-anchor="middle" font-family="serif" font-size="15" font-weight="bold">28</text>
		</g>
	</g>
	<path fill="#183c3d" d="M0 228V0h91Q137 30 88 46Q123 77 54 74Q98 95 59 134L94 185Q168 145 179 198Q263 145 291 228ZM800 0v228H633Q655 178 688 195Q688 158 721 167L737 103Q665 119 694 69Q618 66 665 34Q637 15 672 0Z"/>
	<path fill="#357066" d="M0 0h84Q89 15 45 12T7 38L0 40ZM800 0h-133q-24 21 24 31-20 23 23 31 16-37 86-25zM83 183q41-41 74-8-29-7-74 8zm109 15q59-43 87 4-45-24-87-4z"/>
</svg>`

// Looking through the windows of the three guest houses.
function windowView(id: string) {
	const view = element("span", "trip-window " + id)
	const water = id === "azul"
	const grove = id === "jardim"
	view.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" viewBox="0 0 240 140">
		<path fill="${water ? "#f8b495" : "#91cfdb"}" d="M0 0h240v140H0z"/>
		<circle cx="${water ? 112 : 140}" cy="${water ? 60 : 46}" r="17" fill="#fff3ba"/>
		<path fill="#688f89" d="M0 74l93 -10 42 13 105-13v16H0z"/>
		<path fill="#287c8b" d="M0 78h240v62H0z"/>
		<path fill="#fbe39f" d="M102 80h36v1h-36zm4 5h20v2h-20zm5 5h19v1h-19z"/>
		${water ? "" : houses(63, 85, 0.55, 9, 6)}
		<path fill="var(--wall)" fill-rule="evenodd" d="M0 0h240v140H0z M64 114V70a56 56 0 0 1 112 0v44z"/>
		<path stroke="var(--tiles)" stroke-width="8" fill="none" d="M60 114V70a60 60 0 0 1 120 0v44M0 118h240"/>
		<path fill="var(--tiles)" opacity=".6" d="${row(12, (i) => `M${i * 20} 140l10 -14 10 14Z`)}"/>
		<path fill="#174843" d="M30 90Q2 54 7 28 26 48 30 90M32 90Q16 34 31 17 45 34 32 90M34 90Q39 28 56 26 52 66 34 90Z"/>
		<path fill="#a74524" d="M9 85h44l-6 28H16z"/>
		<path fill="#e76838" d="M9 85h24v28H16z"/>
		<path fill="#215644" d="M228 96L209 47l-24-9 24 6-5-27 4 2 5 31 22-12-19 18 15 40Z"/>
		${row(grove ? 54 : 26, (i) => `<circle cx="${163 + ((i * 19) % 89)}" cy="${(i * i * 3) % (grove ? 70 : 43)}" r="${i % 5 === 1 ? 6 : 14}" fill="${i % 5 === 1 ? (water ? "#ff947b" : "#ffd640") : i % 2 ? "#226152" : "#32886c"}"/>`)}
		<path fill="#b84a28" d="M200 86h46v29h-39z"/>
	</svg>`
	return view
}

const flights = [
	{
		id: "tp531",
		start: "07:10",
		end: "09:55",
		name: "Atlantic 531",
		price: 148,
		detail: "Breakfast on board. A cabin bag and personal item are included.",
	},
	{
		id: "tp535",
		start: "08:30",
		end: "11:15",
		name: "Atlantic 535",
		price: 172,
		detail: "An extra hour of sleep. Includes a checked bag and seat selection.",
	},
	{
		id: "ej17",
		start: "13:45",
		end: "16:30",
		name: "Skybird 17",
		price: 125,
		detail: "A late start and the lowest fare. One personal item fits under your seat.",
	},
]
const stays = [
	{
		id: "sol",
		name: "Casa do Sol",
		price: 145,
		walk: 6,
		detail: "Lemon trees shade a tiled patio just off the tram line. A second-floor walk-up with a little kitchen.",
	},
	{
		id: "azul",
		name: "Terraço Azul",
		price: 168,
		walk: 9,
		detail: "Breakfast on a private roof terrace facing the river. The blue tilework dates back to 1923.",
	},
	{
		id: "jardim",
		name: "Jardim House",
		price: 119,
		walk: 15,
		detail: "A quiet guest room behind the garden walls with two bikes and a basket of warm rolls each morning.",
	},
]
const days = [
	["Thu 8", "Sunny", 21, 12, "Watch the sunset at Miradouro da Graça."],
	["Fri 9", "Showers", 16, 11, "Carry a small umbrella to the tile museum."],
	["Sat 10", "Cloudy", 19, 13, "Bring a light jacket to dinner by the river."],
	["Sun 11", "Sunny", 23, 14, "Pack sunscreen for the walk to Belém."],
	["Mon 12", "Sunny", 22, 12, "Time for a final coffee outside before the flight."],
] as const

const agenda = [
	["Flights that land before noon", "flights", "09:55 arrival · €148 each"],
	["A room near Alfama, under €180 a night", "rooms", "Casa do Sol · €145 a night"],
	["What to pack for the weather", "weather", "A light jacket and an umbrella"],
] as const

function plans(ctx: PageContext) {
	return ctx.state<{ flight?: number; room?: number }>("trip.budget", () => ({}))
}

function checklist(ctx: PageContext, key: string, text: string) {
	const checked = ctx.state("trip.checklist." + ctx.site, () => new Set<string>())
	const label = element("label", "task")
	const box = element("input")
	box.type = "checkbox"
	box.checked = checked.has(key)
	box.onchange = () => {
		if (box.checked) checked.add(key)
		else checked.delete(key)
	}
	label.append(box, text)
	return label
}

function notebook(ctx: PageContext) {
	const { body, navigate } = ctx
	const evening = ctx.url.pathname === "/night"
	const state = ctx.state(evening ? "trip.night" : "trip.postcard", () => ({ night: evening }))
	const crumb = element("header")
	const dates = button("8–12 April ↗", () => navigate("https://calendar.example/2027-04-08"))
	dates.setAttribute("aria-label", "View April 8–12 in Calendar")
	crumb.append(
		button("Travel journal", () => navigate("https://journal.example")),
		" / Portugal",
		dates,
	)
	const card = button(
		"",
		() => {
			state.night = !state.night
			card.setAttribute("aria-pressed", String(state.night))
		},
		"trip-postcard",
	)
	card.innerHTML = panorama
	card.setAttribute("aria-label", "Ride tram 28 at night")
	card.setAttribute("aria-pressed", String(state.night))
	body.append(
		crumb,
		card,
		element("h2", "", "Lisbon in April"),
		element(
			"p",
			"trip-lead",
			"Four days, two of us. Somewhere in Alfama with a view of the river, and no plans for the first afternoon.",
		),
	)
	const { flight, room } = plans(ctx)
	const pickedFlight = flights.find((f) => f.price === flight)
	const pickedRoom = stays.find((s) => s.price === room)
	for (const [label, site, report] of agenda) {
		const block = element("section", "trip-task")
		const saved =
			site === "flights" && pickedFlight
				? `${pickedFlight.end} arrival · €${flight} each`
				: site === "rooms" && pickedRoom
					? `${pickedRoom.name} · €${room} a night`
					: undefined
		const visit = () => navigate(`https://${site}.example`)
		const finding = button(saved ?? report, visit, "finding")
		if (!saved) ctx.finding(site, finding)
		const jump = button("↗", visit, "trip-jump")
		jump.setAttribute("aria-label", `Open ${site}`)
		block.append(checklist(ctx, site, label), jump, finding)
		body.append(block)
	}
	const footer = element("footer")
	footer.append(
		button("Trip budget ↗", () => navigate("https://sheets.example")),
		button("Rádio Alfama ↗", () => navigate("https://radio.example")),
		button("Explore ↗", () => navigate("https://search.example")),
	)
	body.append(footer)
}

function masthead(ctx: PageContext, name: string) {
	const head = element("header")
	head.append(
		element("strong", "", name),
		button("Lisbon in April ↗", () => ctx.navigate("https://notes.example")),
	)
	ctx.body.append(head)
}

function toggle(label: string, active: boolean, run: () => void) {
	const control = button(label, run)
	control.setAttribute("aria-pressed", String(active))
	return control
}

function save(ctx: PageContext, price: number) {
	const budget = plans(ctx)
	const key = ctx.site === "flights" ? "flight" : "room"
	const selected = budget[key] === price
	return button(
		selected ? "Remove from trip" : "Save to trip",
		() => {
			if (selected) delete budget[key]
			else budget[key] = price
			ctx.notice(selected ? "Removed from Lisbon in April" : "Saved to Lisbon in April")
			ctx.refresh()
		},
		"trip-save",
	)
}

function compare(ctx: PageContext) {
	const { body, site, navigate, url } = ctx
	const byAir = site === "flights"
	const entries = byAir ? flights : stays
	const budget = plans(ctx)
	const selected = byAir ? budget.flight : budget.room
	const entry = entries.find((item) => url.pathname === "/" + item.id)
	const filters = ctx.state("trip." + site, () => ({ cheap: false, near: false }))
	masthead(ctx, byAir ? "✈   Wayfare" : "⌂   Escala")
	if (entry) {
		const detail = element("section", "trip-detail")
		detail.append(button(byAir ? "←  All departures" : "←  All stays", () => navigate("/")))
		if ("start" in entry) {
			detail.append(
				element("h2", "", entry.name),
				element("p", "trip-muted", "Thursday, April 8 · 3h 45m · Nonstop"),
				element("p", "trip-fare", `${entry.start} Berlin  →  ${entry.end} Lisbon`),
			)
		} else {
			detail.append(
				windowView(entry.id),
				element("h2", "", entry.name),
				element("p", "trip-muted", `${entry.walk} min walk to Alfama · April 8 – 12`),
			)
		}
		const bill = element("footer")
		bill.append(
			element(
				"strong",
				"",
				byAir ? `€${entry.price * 2} for two` : `€${entry.price * 4} for four nights`,
			),
			save(ctx, entry.price),
		)
		detail.append(
			element("p", "", entry.detail),
			bill,
			button("View trip budget ↗", () => navigate("https://sheets.example")),
		)
		body.append(detail)
		return
	}
	body.append(
		element("h2", "", byAir ? "Berlin → Lisbon" : "Stays near Alfama"),
		element(
			"p",
			"trip-muted",
			byAir
				? "Thursday, April 8  ·  2 travelers  ·  One way"
				: "April 8 – 12  ·  2 guests  ·  Entire place",
		),
	)
	const options = element("div", "trip-options")
	options.append(
		toggle(byAir ? "Arrive by noon" : "Under 10 min walk", filters.near, () => {
			filters.near = !filters.near
			ctx.refresh()
		}),
		toggle("Lowest price first", filters.cheap, () => {
			filters.cheap = !filters.cheap
			ctx.refresh()
		}),
	)
	const list = element("section", "trip-results")
	for (const item of filters.cheap ? [...entries].sort((a, b) => a.price - b.price) : entries) {
		const flight = "start" in item
		if (filters.near && (flight ? item.end >= "12:00" : item.walk >= 10)) continue
		const result = button("", () => navigate("/" + item.id), "trip-result")
		const description = element("span")
		description.append(
			element("strong", "", flight ? `${item.start}   –   ${item.end}` : item.name),
			element("small", "trip-muted", flight ? item.name + " · Nonstop" : `${item.walk} min walk`),
		)
		const cost = element("span")
		cost.append(
			element("strong", "", `€${item.price}`),
			element("small", "trip-muted", flight ? "per person" : "per night"),
		)
		result.append(flight ? element("span", "trip-airline", "✈") : windowView(item.id), description, cost)
		if (selected === item.price) description.append(element("small", "trip-saved", "✓ Saved to trip"))
		list.append(result)
	}
	body.append(options, list)
}

function weather(ctx: PageContext) {
	const { body, url, navigate, refresh } = ctx
	const units = ctx.state("trip.units", () => ({ imperial: false }))
	const temp = (value: number) => (units.imperial ? Math.round(value * 1.8 + 32) : value) + "°"
	const dayPath = (day: (typeof days)[number]) => "/april-" + day[0].split(" ")[1]
	const active = days.find((day) => dayPath(day) === url.pathname) ?? days[0]
	const [date, conditions, high, low, tip] = active
	masthead(ctx, "Weather for April")
	const sky = element("section", "trip-sky " + conditions)
	const switcher = button(units.imperial ? "°F" : "°C", () => {
		units.imperial = !units.imperial
		refresh()
	})
	switcher.title = units.imperial ? "Switch to Celsius" : "Switch to Fahrenheit"
	sky.append(
		switcher,
		element("h2", "", "Lisbon"),
		element("p", "", date + " · " + conditions),
		element("strong", "", temp(high)),
		element("p", "", "Low " + temp(low)),
	)
	const forecast = element("div", "trip-days")
	for (const day of days) {
		const tab = toggle(day[0], active === day, () => navigate(dayPath(day)))
		tab.append(element("strong", "", temp(day[2])), element("small", "trip-muted", day[1]))
		forecast.append(tab)
	}
	body.append(sky, forecast, element("p", "", tip), element("h3", "", "Pack for the week"))
	for (const item of ["Light jacket", "Walking shoes", "Small umbrella"])
		body.append(checklist(ctx, item, item))
}

export function trip(ctx: PageContext) {
	ctx.body.classList.add("trip", "trip-" + ctx.site)
	switch (ctx.site) {
		case "notes":
			return notebook(ctx)
		case "weather":
			return weather(ctx)
		case "rooms":
		case "flights":
			return compare(ctx)
	}
}
