import { button, element, type PageContext } from "../document.ts"

// The riverfront fills the window, while the chart above it keeps its proportions.
const waterfront = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 158" preserveAspectRatio="none" aria-hidden="true">
<path fill="#67548d" d="M0 56Q69 47 176 74T331 86Q420 101 548 72T800 34V158H0"/>
<path fill="#574b88" d="M0 93H800V158H0Z"/>
<path stroke="#e99d94" stroke-linecap="round" stroke-width="2" d="M235 100h28m-3 5h16m36 17h92m-76 6h38m-57-14h28m-16-5h36m112 4h28m-18 5h35m-75-18h46m-110 39h19"/>
<g fill="none" stroke="#382951">
 <path stroke-width="5" d="M146 109V15M389 101V43M0 67L555 84"/>
 <path stroke-width="2" d="M0 64Q74 66 146 18Q282 108 389 46Q487 113 607 37M110 40V69M188 43V72M230 61V74M334 68V77M362 58V78M421 64V80M465 77V81M521 76V84"/>
</g>
<path stroke="#ffd394" stroke-width="2.7" stroke-dasharray="2 13" d="M0 67L555 84"/>
<path fill="#34254e" d="M0 59L31 49L72 72V53H84V79L102 88V71L137 60L173 76V102L204 103V91H218V104H236V114H268L310 146H462L510 110H544V86L585 68L602 81V44H615V65L644 45L667 55V39Q667 26 681 18L685 1L689 18Q703 26 703 39V57H758V158H0Z"/>
<path fill="#171833" d="M0 40L38 53V97L108 75L163 100V123L222 114L311 158H0ZM414 158L538 125V107L589 91L638 109V90L712 67V37H733V65L800 34V158"/>
<path stroke="#ffd9a1" stroke-width="6" stroke-dasharray="8 8" d="M16 66v25M82 103v31M96 103v31M112 103v31M620 85v10M681 42v32M695 42v32M733 93v28M754 93v28M202 130v10M561 120v14M577 120v14M676 120v21"/>
</svg>`

const stars = [
	[160, 36],
	[255, 104],
	[385, 104],
	[480, 36],
	[458, 155],
	[487, 226],
	[418, 287],
	[222, 287],
	[153, 226],
	[182, 155],
	[247, 184],
	[393, 184],
	[320, 226],
] as const
const outline = stars.slice(0, 10)
const links = [
	...outline.map((_, i) => [i, (i + 1) % outline.length] as const),
	[9, 10],
	[10, 12],
	[12, 11],
	[11, 4],
] as const

const chart = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 320" aria-hidden="true">
<g class="star-pup">
<polygon points="${outline.join(" ")}" fill="#ffc177" opacity=".27"/>
<path fill="#fbe8fb" opacity=".56" d="M160 36L182 155L255 104ZM480 36L458 155L385 104ZM320 115Q307 203 222 287H418Q333 203 320 115Z"/>
<path fill="#ff98ad" d="M298 256Q320 300 342 256Z"/>
<path stroke="#fff1d2" stroke-width="5" fill="none" d="M269 244Q293 269 320 241Q347 269 371 244"/>
<path fill="#fff1d2" d="M302 221Q320 214 338 221Q320 262 302 221"/>
</g>
<g stroke="#ffe2a4" stroke-width="2">${links.map(([from, to]) => `<path pathLength="1" d="M${stars[from]}L${stars[to]}"/>`).join("")}</g>
</svg>`

const drawing = (svg: string) => new DOMParser().parseFromString(svg, "image/svg+xml").documentElement

export function space(ctx: PageContext): void {
	const { body } = ctx
	body.classList.add("star-map")
	const lit = ctx.state("space.chart", () => new Set<number>())
	const heading = element("h2")
	const status = element("p")
	status.role = "status"
	const field = element("div", "star-field")
	const sky = drawing(chart)
	const edges = sky.querySelectorAll("path[pathLength]")
	field.append(sky)
	const reset = button("Start over", () => {
		lit.clear()
		paint()
		points[0]?.focus()
	})
	const visit = button("Meet Pingo ↗", () => ctx.navigate("https://dog.example"))
	const points = stars.map(([x, y], i) => {
		const point = button("", () => {
			if (!lit.delete(i)) lit.add(i)
			paint()
		})
		point.ariaLabel = "Star " + (i + 1)
		point.style.left = x / 6.4 + "%"
		point.style.top = y / 3.2 + "%"
		point.style.setProperty("--twinkle", -i * 0.19 + "s")
		field.append(point)
		return point
	})
	function paint() {
		const done = lit.size === stars.length
		body.classList.toggle("revealed", done)
		heading.textContent = done ? "Pingo Major" : "Lisbon after dark"
		status.textContent = done
			? "A little dog above the Tagus."
			: "Connect the stars · " + lit.size + " / " + stars.length
		reset.disabled = !lit.size
		visit.hidden = !done
		for (const [i, point] of points.entries()) point.ariaPressed = String(lit.has(i))
		links.forEach(([a, b], i) => edges[i]?.classList.toggle("joined", lit.has(a) && lit.has(b)))
	}
	const actions = element("div", "star-links")
	actions.append(reset, visit)
	body.append(heading, status, field, actions, drawing(waterfront))
	paint()
}
