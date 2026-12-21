/** Rune paints behind the HTML document. Cut the measured popovers out of the
 * page, including any overlapping menu, and send outside clicks to Rune. */
export function pagePanels(page: HTMLElement) {
	const boxes = new Map<number, number[]>()
	let open = false
	const draw = () => {
		if (!open || !boxes.size) {
			page.style.maskImage = ""
			return
		}
		const holes = Array.from(
			boxes.values(),
			([x = 0, y = 0, w = 0, h = 0, r = 0]) =>
				`<rect x="${x - page.offsetLeft}" y="${y - page.offsetTop}" width="${w}" height="${h}" rx="${r}"/>`,
		).join("")
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%"><mask id="panels"><rect width="100%" height="100%" fill="white"/>${holes}</mask><rect width="100%" height="100%" mask="url(#panels)"/></svg>`
		page.style.maskImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
	}
	return {
		show(value: boolean) {
			page.inert = open = value
			draw()
		},
		measure(line: string) {
			const [id, ...box] = line.slice(6).split(" ").map(Number)
			if (id === undefined) return
			boxes.set(id, box)
			draw()
		},
		drop(ids: readonly number[]) {
			for (const id of ids) if (boxes.delete(id)) draw()
		},
	}
}
