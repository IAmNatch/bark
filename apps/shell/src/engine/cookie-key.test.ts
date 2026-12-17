import { Effect, Exit } from "effect"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { type Seal, sealedCookieKey } from "./cookie-key.ts"
import { CookieKey } from "../content/profile-store.ts"

/** A store that seals by reversing the text, and counts what it was asked. */
const reversing = () => {
	const asked: Array<string> = []
	const flip = (text: string) => [...text].reverse().join("")
	const seal: Seal = {
		protect: (plain) => Effect.sync(() => (asked.push("protect"), "sealed:" + flip(plain))),
		unlock: (sealed) =>
			Effect.sync(() => asked.push("unlock")).pipe(
				Effect.flatMap(() =>
					sealed.startsWith("sealed:")
						? Effect.succeed(flip(sealed.slice("sealed:".length)))
						: Effect.fail("Not sealed here"),
				),
			),
	}
	return { seal, asked }
}

const keyFrom = (file: string, seal: Seal) =>
	Effect.runPromiseExit(
		Effect.gen(function* () {
			const { key } = yield* CookieKey
			return Buffer.from(yield* key).toString("hex")
		}).pipe(Effect.provide(sealedCookieKey(file, seal))),
	)

const dirs: Array<string> = []
const fileIn = () => {
	const dir = mkdtempSync(join(tmpdir(), "bark-cookie-key-"))
	dirs.push(dir)
	return join(dir, "nested", "cookie-store.key")
}
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("sealedCookieKey", () => {
	it("makes a key once, keeps it sealed and gives the same key on the next launch", async () => {
		const file = fileIn()
		const { seal, asked } = reversing()
		const first = await keyFrom(file, seal)
		if (!Exit.isSuccess(first)) throw new Error("No key")
		expect(first.value).toMatch(/^[0-9a-f]{64}$/)
		expect(readFileSync(file, "utf8")).not.toContain(first.value)
		expect(asked).toEqual(["protect", "unlock"])

		const second = await keyFrom(file, seal)
		expect(second).toEqual(Exit.succeed(first.value))
		expect(asked).toEqual(["protect", "unlock", "unlock"])
	})

	it("leaves a file the store will not open as it is", async () => {
		const file = fileIn()
		await keyFrom(file, reversing().seal)
		const kept = readFileSync(file, "utf8")
		writeFileSync(file, "another user's")
		const exit = await keyFrom(file, reversing().seal)
		expect(Exit.isFailure(exit)).toBe(true)
		expect(readFileSync(file, "utf8")).toBe("another user's")
		expect(kept).not.toBe("another user's")
	})

	it("keeps no key the store cannot give back", async () => {
		const file = fileIn()
		const forgetful: Seal = { protect: () => Effect.succeed("sealed:"), unlock: () => Effect.succeed("") }
		expect(Exit.isFailure(await keyFrom(file, forgetful))).toBe(true)
		expect(() => readFileSync(file)).toThrow()
	})
})
