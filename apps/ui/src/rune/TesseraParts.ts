/** Read the explicit Tessera host bindings used by both Settings and command surfaces. */
import type { Node } from "./Host.ts"

/** The Tessera tag `n` is (`ts:sheet` is `sheet`), if it is the outer node of one. */
export const tag = (n: Node | undefined) => n?.attrs.get("data-ts")
/** The part of a Tessera tag `n` is (a field's `input`, a row's `title`). */
export const part = (n: Node | undefined) => n?.attrs.get("data-ts-part")
/** Whether `n` is a part of a Tessera tag `owner` (or of a part of it, `via`). */
export const partOf = (n: Node | undefined, name: string, owner: string, via?: string) => {
	if (!n || part(n) !== name) return false
	const up = n.parent
	if (via === undefined) return tag(up) === owner
	return part(up) === via && tag(up?.parent) === owner
}
export const option = (n: Node | undefined, name: string) => n?.attrs.get(`data-${name}`)
export const roleOf = (n: Node | undefined) => n?.attrs.get("data-ts-role")

/** Walk only within a known component's part depth. */
export function ownerOf(n: Node | undefined, target: string, depth: number) {
	for (let up = n, d = 0; up && d <= depth; up = up.parent, d++) {
		if (tag(up) === target) return up
	}
	return undefined
}
