import { button, element as el, type PageContext } from "../document.ts"

function field(label: string, value = "", type = "text") {
	const input = el("input")
	input.type = type
	input.ariaLabel = input.placeholder = label
	input.value = value
	input.autocomplete = "off"
	return input
}

function bar(...children: HTMLElement[]) {
	const row = el("div", "ws-bar")
	row.append(...children)
	return row
}

const letters = [
	{
		id: "ana",
		name: "Ana Sousa",
		time: "09:32",
		subject: "Dinner by the river?",
		message:
			"Meet me at the ferry terminal on Saturday at seven. We’ll cross to Cacilhas and find a table right on the water. Bring a sweater!\n\nP.S. Pingo is sitting on my keyboard insisting you reply “woof”.",
		link: "See Saturday’s plans",
		url: "https://calendar.example/2027-04-10",
	},
	{
		id: "studio",
		name: "Studio",
		time: "08:40",
		subject: "New designs for review",
		message:
			"The sardine postcards are ready. I borrowed a few colors from that photo of the tiled building you sent me. Which one should we print?",
		link: "Review designs",
		url: "https://figma.example",
	},
	{
		id: "joao",
		name: "João Leal",
		time: "Yesterday",
		subject: "A few places in Alfama",
		message:
			"I found a few places near the tram stop, all under €180 a night. Casa do Sol has a little balcony over the square. The bakery downstairs opens at six.",
		link: "Compare stays",
		url: "https://rooms.example",
	},
	{
		id: "miri",
		name: "Miri Chen",
		time: "Apr 6",
		subject: "Can we squeeze in a day trip?",
		message:
			"If we pick the early flight, we’ll have four full afternoons. Have a look at the numbers and see if we can fit the train to Sintra into our budget.",
		link: "Check our budget",
		url: "https://sheets.example",
	},
	{
		id: "desk",
		name: "The front desk",
		time: "Apr 5",
		subject: "A room for two",
		message:
			"Leave your bags with us when you arrive. We’ll keep them safe until your room is ready at three. The forecast looks lovely for a walk along the river.",
		link: "Check the weather",
		url: "https://weather.example",
	},
	{
		id: "tomas",
		name: "Tomás Lima",
		time: "Apr 2",
		subject: "Don’t forget the notebook",
		message:
			"Write down one thing every evening. The name of a street, something someone said, the price of an espresso. That’s what you’ll want to remember.",
		link: "Open journal",
		url: "https://journal.example",
	},
]

function mail({ body, url, state, navigate, refresh, notice }: PageContext) {
	const inbox = state("work.mail", () => ({
		threads: letters.map((letter, i) => ({
			...letter,
			read: i >= 3,
			starred: i === 2,
			replies: [] as string[],
			draft: "",
		})),
		query: "",
		starred: false,
	}))
	const thread = inbox.threads.find((t) => url.pathname === "/" + t.id)
	if (thread) {
		thread.read = true
		body.append(
			bar(
				button("←  Inbox", () => navigate("/")),
				el("small", "", thread.time),
			),
		)
		const sender = el("div", "sender")
		sender.append(
			el("span", "avatar", thread.name.charAt(0)),
			el("strong", "", thread.name),
			el("small", "", "to me"),
		)
		body.append(
			el("h2", "", thread.subject),
			sender,
			el("p", "letter", thread.message),
			bar(button(thread.link + " ↗", () => navigate(thread.url), "link")),
		)
		for (const text of thread.replies) body.append(el("p", "outgoing", text))
		if (thread.id === "ana" && thread.replies.some((t) => /\bwoof\b/i.test(t))) {
			body.append(
				bar(
					button(
						"🐾  Pingo shared a secret diary ↗",
						() => navigate("https://journal.example/pingo"),
						"link",
					),
				),
			)
		}
		const reply = el("textarea")
		reply.ariaLabel = reply.placeholder = "Reply to " + thread.name
		reply.value = thread.draft
		const send = button(
			"Send reply",
			() => {
				if (!thread.draft.trim()) return
				thread.replies.push(thread.draft.trim())
				thread.draft = ""
				refresh()
				notice("Reply saved in demo mail")
			},
			"primary",
		)
		send.disabled = !thread.draft.trim()
		reply.oninput = () => {
			thread.draft = reply.value
			send.disabled = !thread.draft.trim()
		}
		body.append(reply, bar(send, el("small", "", "Local demo · No email will leave this page")))
		return
	}

	const query = field("Search mail", inbox.query, "search")
	const filter = button("★ Starred", () => {
		inbox.starred = !inbox.starred
		refresh()
	})
	filter.ariaPressed = String(inbox.starred)
	const unread = inbox.threads.filter((t) => !t.read).length
	body.append(
		bar(el("h2", "", "Inbox"), el("small", "", unread + " unread"), query),
		bar(
			filter,
			button("Mark all as read", () => {
				for (const t of inbox.threads) t.read = true
				refresh()
			}),
		),
	)
	const list = el("div", "letters")
	const draw = () => {
		list.replaceChildren()
		for (const t of inbox.threads) {
			if (inbox.starred && !t.starred) continue
			if (
				![t.name, t.subject, t.message, ...t.replies]
					.join(" ")
					.toLowerCase()
					.includes(inbox.query.trim().toLowerCase())
			)
				continue
			const row = el("div", t.read ? "mail-row" : "mail-row unread")
			const open = button("", () => navigate("/" + t.id), "open")
			const text = el("span", "preview")
			text.append(el("strong", "", t.subject), el("span", "", t.replies.at(-1) ?? t.message))
			open.append(
				el("span", "avatar", t.name.charAt(0)),
				el("span", "from", t.name),
				text,
				el("small", "", t.time),
			)
			const star = button(
				t.starred ? "★" : "☆",
				() => {
					t.starred = !t.starred
					draw()
				},
				"star",
			)
			star.ariaLabel = "Star " + t.subject
			star.ariaPressed = String(t.starred)
			row.append(open, star)
			list.append(row)
		}
		if (!list.childElementCount) list.append(el("p", "letter", "No matching messages."))
	}
	query.oninput = () => {
		inbox.query = query.value
		draw()
	}
	draw()
	body.append(list)
}

type Appointment = { day: string; time: string; title: string; site?: string }
function calendar({ body, url, state, navigate, refresh }: PageContext) {
	const events = state<Appointment[]>("work.calendar", () => [
		{ day: "2027-04-06", time: "16:00", title: "Postcard review", site: "figma" },
		{ day: "2027-04-08", time: "07:10", title: "Fly to Lisbon", site: "flights" },
		{ day: "2027-04-08", time: "15:00", title: "Check in", site: "rooms" },
		{ day: "2027-04-09", time: "10:30", title: "Tile museum", site: "notes" },
		{ day: "2027-04-10", time: "19:00", title: "Dinner with Ana", site: "https://mail.example/ana" },
		{ day: "2027-04-11", time: "08:30", title: "Tram 28", site: "journal" },
		{ day: "2027-04-12", time: "11:00", title: "Check out", site: "rooms" },
		{ day: "2027-04-15", time: "14:30", title: "Sprint planning", site: "roadmap" },
	])
	const trip = "2027-04-08"
	const path = url.pathname.slice(1)
	const day = /^[1-9]\d{3}-\d\d-\d\d$/.test(path) && !Number.isNaN(Date.parse(path)) ? path : trip
	const date = new Date(day)
	const on = (month: number, d: number) =>
		new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + month, d))
	const iso = (date: Date) => date.toISOString().slice(0, 10)
	const label = (options: Intl.DateTimeFormatOptions) =>
		date.toLocaleDateString("en-US", { timeZone: "UTC", ...options })
	const step = (delta: number) => {
		const b = button(delta < 0 ? "‹" : "›", () => navigate("/" + iso(on(delta, 1))))
		b.ariaLabel = delta < 0 ? "Previous month" : "Next month"
		b.disabled = on(delta, 1).getUTCFullYear() < 1000 || on(delta, 1).getUTCFullYear() > 9999
		return b
	}
	body.append(
		bar(
			el("h2", "", label({ month: "long", year: "numeric" })),
			button("Trip", () => navigate("/" + trip)),
			step(-1),
			step(1),
		),
	)
	const grid = el("div", "month")
	for (const name of ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]) grid.append(el("small", "", name))
	const first = (on(0, 1).getUTCDay() + 6) % 7
	for (let i = 1; i <= on(1, 0).getUTCDate(); i++) {
		const id = iso(on(0, i))
		const cell = button("", () => navigate("/" + id))
		if (i === 1) cell.style.gridColumnStart = String(first + 1)
		cell.ariaPressed = String(i === date.getUTCDate())
		cell.append(el("strong", "", String(i)))
		const items = events.filter((e) => e.day === id)
		if (items[0])
			cell.append(el("span", "", items.length > 1 ? `${items.length} events` : items[0].title))
		grid.append(cell)
	}
	body.append(grid, el("h3", "", label({ weekday: "long", month: "long", day: "numeric" })))
	for (const event of events
		.filter((e) => e.day === iso(date))
		.sort((a, b) => a.time.localeCompare(b.time))) {
		const { time, title, site } = event
		const action = site
			? button("Open ↗", () => navigate(site), "link")
			: button("Remove", () => {
					events.splice(events.indexOf(event), 1)
					refresh()
				})
		body.append(bar(el("strong", "", time), el("span", "", title), action))
	}
	const time = field("Time", "12:00", "time")
	const title = field("Event title")
	title.maxLength = 80
	const add = () => {
		if (!title.value.trim()) {
			title.focus()
			return
		}
		if (!time.value) {
			time.focus()
			return
		}
		events.push({ day: iso(date), time: time.value, title: title.value.trim() })
		refresh()
	}
	title.onkeydown = (e) => {
		if (e.key === "Enter" && !e.isComposing) add()
	}
	body.append(bar(time, title, button("Add event", add, "primary")))
}

type Expense = { name: string; quantity: number; rate: number; source?: "flight" | "room" }
function sheets({ body, state, navigate, refresh }: PageContext) {
	const trip = state<{ flight?: number; room?: number }>("trip.budget", () => ({}))
	const rows = state<Expense[]>("work.sheets", () => [
		{ name: "Flights", quantity: 2, rate: 148, source: "flight" },
		{ name: "Accommodation", quantity: 4, rate: 145, source: "room" },
		{ name: "Meals", quantity: 5, rate: 48 },
		{ name: "Tram passes", quantity: 2, rate: 25 },
		{ name: "Museum tickets", quantity: 2, rate: 15 },
	])
	const money = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" })
	const table = el("table")
	const head = table.createTHead()
	for (const labels of [
		["", "A", "B", "C", "D"],
		["1", "Expense", "Qty", "Unit (€)", "Total"],
	]) {
		const row = head.insertRow()
		for (const value of labels) row.append(el("th", "", value))
	}
	const grid = table.createTBody()
	const foot = table.createTFoot().insertRow()
	const label = foot.insertCell()
	label.colSpan = 4
	label.textContent = "Trip total"
	const total = foot.insertCell()
	total.ariaLive = "polite"
	const formula = el("span", "formula")
	const rowTotals: HTMLTableCellElement[] = []
	const unitPrice = (item: Expense) => (item.source ? (trip[item.source] ?? item.rate) : item.rate)
	const recalculate = () => {
		let sum = 0
		rows.forEach((item, i) => {
			const cost = Math.round(item.quantity * unitPrice(item) * 100)
			sum += cost
			const cell = rowTotals[i]
			if (cell) cell.textContent = money.format(cost / 100)
		})
		total.textContent = money.format(sum / 100)
		formula.textContent = `ƒx   =SUM(D2:D${rows.length + 1})`
	}
	rows.forEach((item, i) => {
		const row = grid.insertRow()
		row.append(el("th", "", String(i + 2)))
		const name = field("Expense " + (i + 2), item.name)
		name.oninput = () => {
			item.name = name.value
		}
		row.insertCell().append(name)
		for (const key of ["quantity", "rate"] as const) {
			const input = field(
				key + " " + (i + 2),
				String(key === "rate" ? unitPrice(item) : item.quantity),
				"number",
			)
			input.step = key === "quantity" ? "1" : "0.01"
			input.min = "0"
			input.max = "99999"
			input.oninput = () => {
				if (!input.validity.valid) return
				item[key] = Number(input.value)
				if (key === "rate") delete item.source
				recalculate()
			}
			input.onblur = () => {
				input.value = String(key === "rate" ? unitPrice(item) : item.quantity)
			}
			row.insertCell().append(input)
		}
		rowTotals.push(row.insertCell())
	})
	recalculate()
	const remove = button("Remove last row", () => {
		rows.pop()
		refresh()
	})
	remove.disabled = rows.length === 1
	body.append(
		bar(
			el("h2", "", "Trip budget"),
			button(
				"＋ Row",
				() => {
					rows.push({ name: "", quantity: 1, rate: 0 })
					refresh()
				},
				"primary",
			),
			remove,
		),
		bar(formula),
		table,
		bar(
			button("Flights ↗", () => navigate("flights")),
			button("Stays ↗", () => navigate("rooms")),
			button("Trip notes ↗", () => navigate("notes")),
		),
	)
}

function journal({ body, url, state, navigate }: PageContext) {
	const entries = state("work.journal", () => [
		{
			id: "tram",
			title: "A seat on the 28",
			date: "8 April",
			text: "The tram took the corner so tightly I could have picked a lemon from someone’s balcony.\n\nWe got off a stop too early and found a tiny bakery with two chairs in the sun. The man at the counter put cinnamon on everything.",
		},
		{
			id: "graca",
			title: "The view from Graça",
			date: "9 April",
			text: "At six, all the washing on the line turned gold. Down below us a little boy was teaching his sister to whistle.",
		},
		{
			id: "belem",
			title: "An afternoon in Belém",
			date: "10 April",
			text: "One warm tart each. Two more for the walk back.",
		},
	])
	if (url.pathname === "/pingo" && !entries.some((e) => e.id === "pingo")) {
		entries.unshift({
			id: "pingo",
			title: "A very good day",
			date: "Pingo’s secret diary",
			text: "07:00   Breakfast. Excellent.\n07:06   Convinced the other human I had no breakfast. Excellent again.\n09:32   Sent an important email.\n19:00   Ferry with Ana. Saw the biggest stick in the world. The humans called it a bridge.",
		})
	}
	const entry = entries.find((e) => url.pathname === "/" + e.id) ?? entries[0]
	if (!entry) return
	const list = el("nav")
	list.ariaLabel = "Journal entries"
	const title = field("Untitled", entry.title)
	for (const item of entries) {
		const tab = button(item.title || "Untitled", () => navigate("/" + item.id))
		if (item === entry) {
			tab.ariaCurrent = "page"
			title.oninput = () => {
				item.title = title.value
				tab.textContent = item.title || "Untitled"
			}
		}
		list.append(tab)
	}
	const note = el("textarea")
	note.ariaLabel = note.placeholder = "Write about your day…"
	note.value = entry.text
	const words = el("small")
	const count = () => {
		entry.text = note.value
		const n = entry.text.match(/\S+/g)?.length ?? 0
		words.textContent = n === 1 ? "1 word" : n + " words"
	}
	note.oninput = count
	count()
	const add = button(
		"＋ New entry",
		() => {
			const id = "entry-" + entries.length
			entries.unshift({ id, title: "", date: "Lisbon · April", text: "" })
			navigate("/" + id)
		},
		"primary",
	)
	const paper = el("section", "paper")
	if (entry.id === "pingo") paper.classList.add("pingo")
	paper.append(
		el("small", "", entry.date),
		title,
		note,
		bar(words, el("small", "", "Saved for this session")),
	)
	body.append(
		bar(el("h2", "", "Travel journal"), add),
		list,
		paper,
		bar(
			button("Trip notes ↗", () => navigate("notes")),
			button("Mail ↗", () => navigate("mail")),
			...(entry.id === "pingo" ? [button("Pingo’s park ↗", () => navigate("dog"))] : []),
		),
	)
}

export function workspaces(ctx: PageContext) {
	ctx.body.classList.add("workspace", "ws-" + ctx.site)
	switch (ctx.site) {
		case "mail":
			return mail(ctx)
		case "calendar":
			return calendar(ctx)
		case "sheets":
			return sheets(ctx)
		case "journal":
			return journal(ctx)
	}
}
