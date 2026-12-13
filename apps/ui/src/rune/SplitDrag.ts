import { type BrowserState, ShellCommand, type SplitSide } from "@bark/protocol"
import { panesWith } from "../SplitDrop.ts"
import type { Input, Node } from "./Host.ts"

const edgeWidth = (width: number) => Math.min(width / 2, Math.max(120, width * 0.3))

export function splitDragStyle(
	n: Node,
	a: Record<string, string>,
	w: number,
	h: number,
	state: BrowserState | null,
) {
	if (!n.parent?.has("split-drop") || state?.overlay?._tag !== "SplitDrop") return false
	if (n.has("split-drop-full")) {
		const width = Math.min(w, 240)
		Object.assign(a, {
			absolute: "1",
			left: String((w - width) / 2),
			top: String((h - 36) / 2),
			width: String(width),
			height: "36",
			radius: "18",
			fill: "ink-palette",
			shadow: "1",
			align: "center",
			justify: "center",
		})
		return true
	}
	const left = n.has("left")
	let width = edgeWidth(w)
	if (n.has("split-drop-preview")) {
		width = w / (panesWith(state, state.overlay.tab) ?? 1)
		a.radius = "10"
	} else if (n.has("split-drop-edge")) {
		a.label = left ? "split-drop-left" : "split-drop-right"
	} else return false
	Object.assign(a, {
		absolute: "1",
		left: String(left ? 0 : w - width),
		top: "0",
		width: String(width),
		height: String(h),
	})
	return true
}

interface OverlayDocument {
	find(name: string): number | undefined
	input(event: typeof Input.Type): boolean
}

// The drag stays captured by the main window. The separate overlay receives
// logical edge transitions only, never raw motion for every frame.
export function splitDrag(
	overlay: () => OverlayDocument | undefined,
	state: () => BrowserState,
	send: (command: ShellCommand) => void,
) {
	let over: SplitSide | undefined
	return (event: typeof Input.Type) => {
		const { kind, x, rect, value } = event
		if (kind !== "dragover" && kind !== "drop" && kind !== "dragend" && kind !== "dragstart") return
		let side: SplitSide | undefined
		if ((kind === "dragover" || kind === "drop") && value === "split-panes" && x !== undefined && rect) {
			const width = rect[2]
			const edge = edgeWidth(width)
			if (x >= 0 && x < width) side = x < edge ? "Left" : x >= width - edge ? "Right" : undefined
		}
		if (side === over && kind !== "drop") return
		const doc = overlay()
		const edgeId = (side: SplitSide) =>
			doc?.find(side === "Left" ? "split-drop-left" : "split-drop-right")
		if (over) {
			const id = edgeId(over)
			if (id !== undefined) doc?.input({ id, kind: "dragleave" })
			over = undefined
		}
		if (!side) return
		const browser = state()
		if (browser.overlay?._tag !== "SplitDrop") return
		if (kind === "drop") {
			const id = browser.overlay.tab
			if (panesWith(browser, id) === null) return
			send(ShellCommand.cases.SplitWithTab.make({ id, side }))
			return
		}
		const id = edgeId(side)
		if (id !== undefined && doc?.input({ id, kind: "dragenter" })) over = side
	}
}
