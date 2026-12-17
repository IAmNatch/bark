import { expect, it } from "vitest"
import { encodeChromeCommand, encodeHostCommand } from "./HostCommands.ts"

it("encodes valid Rune host and chrome commands to JSON", () => {
	expect(JSON.parse(encodeHostCommand({ op: "scheme", id: 1, dark: true })!)).toEqual({
		op: "scheme",
		id: 1,
		dark: true,
	})
	expect(
		JSON.parse(
			encodeHostCommand({
				op: "linkPreview",
				id: 1,
				lead: "Open ",
				emphasis: "https://example.com",
				trail: " in Peek",
				fill: "#121212",
				x: 10,
				y: 20,
				width: 300,
				height: 200,
			})!,
		),
	).toMatchObject({ op: "linkPreview", id: 1, emphasis: "https://example.com" })
	expect(JSON.parse(encodeChromeCommand({ op: "show", id: 2 })!)).toEqual({ op: "show", id: 2 })
})

it("rejects malformed host and chrome commands instead of writing them", () => {
	const errors: unknown[] = []
	const original = console.error
	console.error = (...args: unknown[]) => errors.push(args)
	try {
		expect(encodeHostCommand({ op: "scheme", id: 1.5, dark: true })).toBeUndefined()
		expect(encodeChromeCommand({ op: "show", id: Number.NaN })).toBeUndefined()
	} finally {
		console.error = original
	}
	expect(errors).toHaveLength(2)
})
