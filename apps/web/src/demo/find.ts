/** Highlight text in the current document without modifying editable fields or breaking
 * the site's own DOM references. Only move the embedded viewport, never the landing page. */
export function pageFind(view: HTMLElement) {
	let query = ""
	let cursor = -1
	const clear = () => {
		query = ""
		cursor = -1
		CSS.highlights?.delete("bark-match")
		CSS.highlights?.delete("bark-current")
	}
	const search = (text: string, forward: boolean) => {
		if (!text) {
			clear()
			return { matches: 0, active: 0 }
		}
		const nodes = document.createTreeWalker(view, NodeFilter.SHOW_TEXT)
		const ranges: Range[] = []
		// Match against the original UTF-16 indices, including letters whose case fold grows.
		const needle = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu")
		for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
			if (
				!node.parentElement?.getClientRects().length ||
				node.parentElement.closest('textarea,select,[aria-hidden="true"]')
			)
				continue
			for (const match of (node.nodeValue ?? "").matchAll(needle)) {
				const range = document.createRange()
				range.setStart(node, match.index)
				range.setEnd(node, match.index + match[0].length)
				ranges.push(range)
			}
		}
		const matches = ranges.length
		cursor = matches === 0 ? -1 : query === text ? (cursor + matches + (forward ? 1 : -1)) % matches : 0
		query = text
		const active = ranges[cursor]
		if (CSS.highlights) {
			CSS.highlights.set("bark-match", new Highlight(...ranges))
			CSS.highlights.set("bark-current", new Highlight(...(active ? [active] : [])))
		}
		if (active) {
			const box = active.getBoundingClientRect()
			const pane = view.getBoundingClientRect()
			if (box.top < pane.top + 65 || box.bottom > pane.bottom)
				view.scrollTop += box.top - pane.top - pane.height / 2
		}
		return { matches, active: cursor + 1 }
	}
	return { search, clear }
}
