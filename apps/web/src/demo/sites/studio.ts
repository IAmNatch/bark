import { element as el, button, type PageContext } from "../document.ts"

function row(className: string, ...children: Node[]) {
	const host = el("div", className)
	host.append(...children)
	return host
}

function input(name: string, value: string, edit: (text: string) => void) {
	const field = el("input")
	field.setAttribute("aria-label", name)
	field.placeholder = name
	field.value = value
	field.oninput = () => edit(field.value)
	return field
}

const paints = [
	["Riviera", "#fff1c6", "#123eac", "#ef491f"],
	["Olive", "#f2e8b6", "#104b3d", "#e26893"],
	["Midnight", "#19275c", "#eae8cf", "#87bdff"],
	["Piri piri", "#e8432d", "#fff0bc", "#54213a"],
] as const

// The screen print is built from three plates. Every path uses the document's own ink variables.
function plate(index: number, bones: boolean) {
	const ns = "http://www.w3.org/2000/svg"
	const svg = document.createElementNS(ns, "svg")
	svg.setAttribute("viewBox", "0 0 300 58")
	svg.setAttribute("aria-hidden", "true")
	function path(d: string, fill = "currentColor") {
		const platePath = document.createElementNS(ns, "path")
		platePath.setAttribute("d", d)
		platePath.setAttribute("fill", fill)
		svg.append(platePath)
	}
	if (bones) {
		path("M50 20C57-10 5 0 24 29C5 58 57 68 50 38H250C243 68 295 58 276 29C295 0 243-10 250 20Z")
		return svg
	}
	path(
		"M2 32Q28 10 69 5Q112 0 164 6L181 0L175 8Q221 14 255 27L297 4L286 29L297 54L255 32Q204 46 126 53L107 58L104 53Q38 56 2 32",
	)
	const paper = "var(--paper)"
	path("M42 13Q62 28 44 45Q55 28 42 13M21 27a5 5 0 1 0 10 0a5 5 0 1 0-10 0", paper)
	if (index === 0) {
		for (let x = 68; x < 198; x += 16) path(`M${x} 12q-19 18 2 31q-10-15 4-31`, paper)
	} else if (index === 1) {
		for (let x = 67; x < 195; x += 20)
			path(`M${x} 20a4 4 0 1 0 8 0a4 4 0 1 0-8 0m9 14a4 4 0 1 0 8 0a4 4 0 1 0-8 0`, paper)
	} else {
		path("M60 28C87 0 95 50 124 23S164 40 207 25Q181 43 159 32T118 35T80 30T60 28", paper)
	}
	return svg
}

function design(ctx: PageContext) {
	const art = ctx.state("studio.poster", () => ({
		title: "Lisboa",
		footer: "8 — 12  ·  ABRIL",
		typeface: "Grotesk",
		palette: 0,
		flipped: false,
		stamp: true,
		preview: false,
	}))
	const bar = row(
		"studio-bar",
		el("span", "studio-mark", "✣"),
		el("strong", "", "Trip journal"),
		el("span", "studio-meta", "/  Cover design"),
		button(
			art.preview ? "Exit preview" : "▷  Present",
			() => {
				art.preview = !art.preview
				ctx.refresh()
			},
			"studio-action",
		),
	)
	const title = el("strong")
	const line = el("small", "", art.footer)
	const stampIcon = el("span", "studio-stamp", "✹")
	const fish = el("div", "studio-fish")
	const print = row(
		"studio-print",
		row("studio-caption", el("span", "", "PORTUGAL"), el("span", "", "38°43′ N")),
		title,
		fish,
		stampIcon,
		line,
	)
	const paint = () => {
		const [, paper, ink, pop] = paints[art.palette] ?? paints[0]
		print.style.setProperty("--paper", paper)
		print.style.setProperty("--ink1", ink)
		print.style.setProperty("--ink2", pop)
		print.classList.toggle("stamped", art.stamp)
		fish.classList.toggle("flipped", art.flipped)
	}
	const letter = () => {
		title.textContent = art.title.trim() || "Lisboa"
		title.dataset.typeface = art.typeface
		// Scale wide letters down before they reach the trim edge.
		const units = Array.from(title.textContent.toUpperCase()).reduce(
			(sum, c) => sum + (/[MW]/.test(c) ? 1 : /[IJ ]/.test(c) ? 0.4 : 0.76),
			0,
		)
		title.style.fontSize = Math.min(20, 87 / units) + "cqw"
		const bark = art.title.trim().toLowerCase() === "bark"
		stampIcon.textContent = bark ? "🐾" : "✹"
		fish.classList.toggle("studio-bones", bark)
		fish.replaceChildren(...[0, 1, 2].map((i) => plate(i, bark)))
		print.setAttribute("aria-label", `Travel poster with ${bark ? "dog bones" : "sardines"}`)
	}
	paint()
	letter()
	const canvas = row("studio-canvas", row("studio-art", print))
	const frame = row("studio-workbench", canvas)
	ctx.body.append(bar, frame)
	if (art.preview) return
	const name = input("Poster title", art.title, (value) => {
		art.title = value
		letter()
	})
	name.maxLength = 14
	const footer = input("Caption", art.footer, (value) => {
		art.footer = value
		line.textContent = value
	})
	footer.maxLength = 22
	const face = el("select")
	face.setAttribute("aria-label", "Typeface")
	for (const label of ["Grotesk", "Serif", "Mono"]) {
		const option = el("option", "", label)
		option.selected = label === art.typeface
		face.append(option)
	}
	face.onchange = () => {
		art.typeface = face.value
		letter()
	}
	const swatches = row("studio-swatches")
	paints.forEach(([label, paper, ink, pop], index) => {
		const swatch = button("", () => {
			art.palette = index
			paint()
			for (const option of swatches.children)
				option.setAttribute("aria-pressed", String(option === swatch))
		})
		swatch.setAttribute("aria-label", label)
		swatch.title = label
		swatch.setAttribute("aria-pressed", String(index === art.palette))
		swatch.style.background = `linear-gradient(90deg, ${paper} 35%, ${ink} 35% 70%, ${pop} 70%)`
		swatches.append(swatch)
	})
	const stamp = el("input")
	stamp.type = "checkbox"
	stamp.checked = art.stamp
	stamp.onchange = () => {
		art.stamp = stamp.checked
		paint()
	}
	const label = el("label")
	label.append(stamp, " Sun stamp")
	const flip = button("⇆  Flip illustration", () => {
		art.flipped = !art.flipped
		paint()
	})
	title.onclick = () => name.select()
	line.onclick = () => footer.select()
	fish.onclick = () => flip.click()
	frame.append(
		row(
			"studio-tools",
			el("strong", "", "Design"),
			el("span", "", "Title"),
			name,
			el("span", "", "Typeface"),
			face,
			el("span", "", "Caption"),
			footer,
			el("span", "", "Print colors"),
			swatches,
			flip,
			label,
			button("Open trip notes ↗", () => ctx.navigate("https://notes.example")),
		),
	)
}

const stages = ["To do", "In progress", "Done"] as const
type Stage = (typeof stages)[number]
type Review = {
	number: number
	file: string
	before: string
	after: string
	author: string
	approved: boolean
	merged: boolean
	comments: string[]
	draft: string
}
type Issue = { id: number; title: string; stage: Stage; review?: Review }

function seed() {
	const issues: Issue[] = []
	function add(title: string, stage: Stage, review?: Review) {
		issues.push({ id: 71 + issues.length, title, stage, review })
	}
	function review(number: number, author: string, file: string, before: string, after: string): Review {
		return {
			number,
			author,
			file,
			before,
			after,
			approved: false,
			merged: false,
			comments: [],
			draft: "",
		}
	}
	add("Polish tab groups", "To do", review(44, "João", "Groups.ts", "const tabGap = 8", "const tabGap = 4"))
	add("Test keyboard navigation", "To do")
	add("Update release notes", "To do")
	add(
		"Add a new theme",
		"In progress",
		review(43, "Ana", "Themes.ts", 'const sky = "#ffffff"', 'const sky = "#bcd8ff"'),
	)
	add(
		"Remember the active space",
		"In progress",
		review(42, "João", "Window.ts", "select(spaces[0])", "select(lastActive ?? spaces[0])"),
	)
	add("Refine sidebar spacing", "Done")
	add("Add the first-run tour", "Done")
	return { issues, draft: "" }
}

type Project = ReturnType<typeof seed>

function board(ctx: PageContext, project: Project) {
	const { issues } = project
	const count = issues.filter((issue) => issue.stage === "Done").length
	const meter = el("progress")
	meter.value = count
	meter.max = issues.length
	meter.setAttribute("aria-label", "Release progress")
	const bar = row(
		"studio-bar",
		el("span", "studio-mark", "◩"),
		el("strong", "", "Workspace"),
		el("span", "studio-meta", "/  Roadmap"),
		button("Pull requests ↗", () => ctx.navigate("https://pulls.example")),
	)
	const title = row(
		"studio-title",
		el("h2", "", "Spring release"),
		meter,
		el("small", "", `${count}/${issues.length}`),
	)
	const form = el("form", "studio-form")
	const name = input("New issue", project.draft, (text) => (project.draft = text))
	name.required = true
	name.maxLength = 80
	const add = el("button", "studio-action", "+ Add")
	form.append(name, add)
	form.onsubmit = (event) => {
		event.preventDefault()
		if (!project.draft.trim()) return
		issues.push({ id: 71 + issues.length, title: project.draft.trim(), stage: "To do" })
		project.draft = ""
		ctx.refresh()
	}
	const columns = row("studio-columns")
	let dragging: Issue | undefined
	const move = (issue: Issue, stage: Stage) => {
		if (issue.stage === stage) return
		issue.stage = stage
		ctx.refresh()
	}
	for (const stage of stages) {
		const items = issues.filter((issue) => issue.stage === stage)
		const lane = row(
			"studio-lane",
			row("studio-heading", el("b", "", stage), el("small", "", String(items.length))),
		)
		lane.ondragover = (event) => {
			if (!dragging || dragging.stage === stage) return
			event.preventDefault()
			lane.classList.add("studio-drop")
		}
		lane.ondragleave = () => lane.classList.remove("studio-drop")
		lane.ondrop = (event) => {
			if (!dragging) return
			event.preventDefault()
			lane.classList.remove("studio-drop")
			move(dragging, stage)
		}
		for (const issue of items) {
			const select = el("select")
			select.setAttribute("aria-label", `Status of ${issue.title}`)
			for (const s of stages) {
				const option = el("option", "", s)
				option.selected = s === stage
				select.append(option)
			}
			select.onchange = () => move(issue, stages[select.selectedIndex] ?? stage)
			const footer = row("studio-footer", select)
			const review = issue.review
			if (review)
				footer.append(
					button(
						`#${review.number}`,
						() => ctx.navigate(`https://pulls.example/${review.number}`),
						"studio-ref",
					),
				)
			const card = row(
				"studio-card",
				el("small", "", `BRK-${issue.id}`),
				el("strong", "", issue.title),
				footer,
			)
			card.draggable = true
			card.ondragstart = (event) => {
				dragging = issue
				event.dataTransfer?.setData("text/plain", issue.title)
			}
			card.ondragend = () => {
				dragging = undefined
				for (const item of columns.children) item.classList.remove("studio-drop")
			}
			lane.append(card)
		}
		columns.append(lane)
	}
	ctx.body.append(bar, title, form, columns)
}

function pulls(ctx: PageContext, project: Project) {
	const all = project.issues.flatMap((issue) => (issue.review ? [{ issue, review: issue.review }] : []))
	const active = all.find(({ review }) => ctx.url.pathname === "/" + review.number)
	const bar = row(
		"studio-bar",
		el("span", "studio-mark", "⑂"),
		el("strong", "", "studio / browser"),
		button("Roadmap ↗", () => ctx.navigate("https://roadmap.example")),
	)
	const wrap = row("studio-reviews")
	ctx.body.append(bar, wrap)
	if (!active) {
		const merged = ctx.url.searchParams.get("view") === "merged"
		wrap.append(el("h2", "", "Pull requests"))
		const tabs = row("studio-tabs")
		for (const closed of [false, true]) {
			const count = all.filter(({ review }) => review.merged === closed).length
			const tab = button(`${closed ? "Merged" : "Open"}  ${count}`, () =>
				ctx.navigate(closed ? "/?view=merged" : "/"),
			)
			tab.setAttribute("aria-pressed", String(closed === merged))
			tabs.append(tab)
		}
		wrap.append(tabs)
		const shown = all.filter(({ review }) => review.merged === merged)
		for (const { issue, review } of shown) {
			const link = button("", () => ctx.navigate("/" + review.number), "studio-pr")
			link.append(
				el("span", "studio-branch", review.merged ? "⤳" : "⑂"),
				row(
					"",
					el("strong", "", issue.title),
					el(
						"small",
						"",
						`#${review.number} by ${review.author} · ${review.comments.length} ${review.comments.length === 1 ? "comment" : "comments"}`,
					),
				),
				el("small", "", review.merged ? "Merged" : review.approved ? "Approved" : "Review →"),
			)
			wrap.append(link)
		}
		if (!shown.length) wrap.append(el("p", "studio-empty", merged ? "No merges yet." : "All caught up!"))
		return
	}
	const { issue, review } = active
	const back = button("← All pull requests", () => ctx.navigate(review.merged ? "/?view=merged" : "/"))
	wrap.append(
		back,
		el("h2", "", issue.title + " #" + review.number),
		el(
			"p",
			"studio-meta",
			`${review.author} · ${review.merged ? "Merged into main" : "1 commit into main"} · BRK-${issue.id}`,
		),
		row(
			"studio-diff",
			el("code", "", review.file),
			el("code", "", "−  " + review.before),
			el("code", "", "+  " + review.after),
		),
	)
	for (const comment of review.comments)
		wrap.append(row("studio-comment", el("b", "", "You"), el("p", "", comment)))
	const form = el("form", "studio-form")
	const field = input("Leave a comment", review.draft, (text) => (review.draft = text))
	field.required = true
	field.maxLength = 400
	form.onsubmit = (event) => {
		event.preventDefault()
		if (!review.draft.trim()) return
		review.comments.push(review.draft.trim())
		review.draft = ""
		ctx.refresh()
	}
	form.append(field, el("button", "", "Comment"))
	wrap.append(form)
	if (review.merged) {
		wrap.append(
			button("View on roadmap ↗", () => ctx.navigate("https://roadmap.example"), "studio-action"),
		)
		return
	}
	const approve = button(review.approved ? "✓ Approved" : "Approve", () => {
		review.approved = !review.approved
		ctx.refresh()
	})
	approve.setAttribute("aria-pressed", String(review.approved))
	const merge = button(
		"Merge pull request",
		() => {
			review.merged = true
			issue.stage = "Done"
			ctx.refresh()
			ctx.notice(`BRK-${issue.id} moved to Done`)
		},
		"studio-action",
	)
	merge.disabled = !review.approved
	wrap.append(row("studio-footer", approve, merge))
}

export function studio(ctx: PageContext): void {
	ctx.body.classList.add("studio", "studio-" + ctx.site)
	if (ctx.site === "figma") return design(ctx)
	const project = ctx.state("studio.project", seed)
	if (ctx.site === "roadmap") board(ctx, project)
	else pulls(ctx, project)
}
