/**
 * A document's presses replayed against Rune's own layout of its tree, off screen (`offscreen.ts`), for a
 * smoke run whose window the system does not present. A test harness's alone: the shipped shell's
 * documents press through their native view (`control` in `Document.ts`).
 */
import type { runeDocument } from "./Document.ts"
import { offscreenInput } from "./offscreen.ts"

type RuneDocument = ReturnType<typeof runeDocument>

/**
 * Keeps the tree a document draws (`observe`, given to `runeDocument`), and once it is `attach`ed,
 * presses its parts by name through the document's own input, as Rune hit-tests them.
 */
export const replayInput = (binary: string) => {
	const layout = offscreenInput(binary)
	return {
		observe: layout.update,
		attach: (doc: RuneDocument) => {
			const keyOf = (name: string) => {
				const key = doc.find(name)
				if (key === undefined) throw new Error("Missing " + name)
				return key
			}
			const press = (name: string, event: ReturnType<typeof layout.click>) => {
				if (!doc.input(event)) throw new Error("Unhandled " + name)
			}
			return {
				/** Lays the part out, which fails when it is missing or clipped. */
				check: (name: string) => layout.check(keyOf(name), doc.size()),
				click: (name: string) => press(name, layout.click(keyOf(name), doc.size())),
				step: (name: string) => press(name, layout.step(keyOf(name), doc.size())),
			}
		},
	}
}
