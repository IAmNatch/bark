import { Effect } from "effect"
import { mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { it, expect } from "vitest"
import { forwardLink, receiveLinks } from "./activation.ts"
import { webAddress } from "../web-address.ts"

it("forwards web links to the open profile only while its scope is active", async () => {
	const root = mkdtempSync(join(process.platform === "darwin" ? "/tmp" : tmpdir(), "bark-"))
	const seen: string[] = []
	try {
		await Effect.runPromise(
			Effect.scoped(
				Effect.gen(function* () {
					yield* receiveLinks(root, (text) => {
						if (!webAddress(text)) return false
						seen.push(text)
						return true
					})
					expect(yield* Effect.promise(() => forwardLink(root, "file:///secret"))).toBe(false)
					expect(yield* Effect.promise(() => forwardLink(root, "https://localhost/one"))).toBe(true)
					expect(
						yield* Effect.promise(() =>
							forwardLink(root, "https://localhost/one\nhttps://localhost/two"),
						),
					).toBe(false)
					expect(seen).toEqual(["https://localhost/one"])
				}),
			),
		)
		expect(await forwardLink(root, "https://localhost/two")).toBe(false)
	} finally {
		rmSync(root, { recursive: true, force: true })
	}
})
