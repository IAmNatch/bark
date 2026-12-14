import { describe, expect, it } from "vitest"
import { Effect, Option } from "effect"
import type { Session } from "@bark/engine"
import { tintOfIcon } from "./favicon-tint.ts"

/** A PNG's first bytes: what the desktop is asked to decode. */
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

/** A session whose every fetch gives `body`. */
const sessionGiving = (body: Uint8Array, type: string) => {
	const fetch: Session["fetch"] = () =>
		Effect.succeed(new Response(Buffer.from(body), { headers: { "content-type": type } }))
	// SAFETY: a tint reads its icon through `fetch` alone, and nothing else of the session.
	return { fetch } as Session
}

/** `size` by `size` BGRA pixels, all of one colour. */
const solid = (size: number, [b, g, r]: readonly [number, number, number]) => {
	const pixels = new Uint8Array(size * size * 4)
	for (let at = 0; at < pixels.length; at += 4) pixels.set([b, g, r, 255], at)
	return pixels
}

describe("A Favorite's ring", () => {
	it("takes its colour from the icon the desktop decodes", async () => {
		const asked: Array<number> = []
		const tint = await Effect.runPromise(
			tintOfIcon(sessionGiving(PNG, "image/png"), "https://a.example/icon.png", (image, size) =>
				Effect.sync(() => {
					asked.push(image.length, size)
					return Option.some(solid(size, [0x30, 0x20, 0xe0]))
				}),
			),
		)
		expect(tint).toBe("#e02030")
		expect(asked).toEqual([PNG.length, 32])
	})

	it("keeps the theme's colour when the desktop cannot decode the icon", async () => {
		const tint = await Effect.runPromise(
			tintOfIcon(
				sessionGiving(PNG, "image/png"),
				"https://a.example/icon.png",
				() => Effect.succeedNone,
			),
		)
		expect(tint).toBeNull()
	})
})
