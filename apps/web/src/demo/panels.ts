import type { BrowserState } from "@bark/protocol"

/** Rune paints behind the HTML document and the agents' orbs. Cut out only the panels the shell has open.
 * Some surfaces (including the palette) keep their layout between presentations. */
export function pagePanels(page: HTMLElement, orbs: HTMLElement) {
	const boxes = new Map<number, { kind: string; rect: number[] }>()
	let overlay: BrowserState["overlay"]
	let menu = false
	const draw = () => {
		cut(page)
		cut(orbs)
	}
	const cut = (layer: HTMLElement) => {
		const holes: string[] = []
		for (const { kind, rect } of boxes.values()) {
			if (kind === "Menu" ? !menu : kind !== overlay?._tag) continue
			const [x = 0, y = 0, w = 0, h = 0, r = 0] = rect
			holes.push(
				`<rect x="${x - layer.offsetLeft}" y="${y - layer.offsetTop}" width="${w}" height="${h}" rx="${Math.min(w / 2, h / 2, r)}"/>`,
			)
		}
		if (!holes.length) {
			layer.style.maskImage = ""
			return
		}
		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%"><mask id="panels"><rect width="100%" height="100%" fill="white"/>${holes.join("")}</mask><rect width="100%" height="100%" mask="url(#panels)"/></svg>`
		layer.style.maskImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
	}
	return {
		show(state: BrowserState) {
			overlay = state.overlay
			menu = !!state.menu
			page.inert = !!overlay || menu
			draw()
		},
		measure(line: string) {
			const [, kind, id, ...box] = line.split(" ")
			if (!kind || !id) return
			boxes.set(Number(id), { kind, rect: box.map(Number) })
			draw()
		},
		drop(ids: readonly number[]) {
			for (const id of ids) if (boxes.delete(id)) draw()
		},
	}
}
