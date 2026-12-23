import { describe, expect, it } from "vitest"
import { linksIn, MAX_PASTED_LINKS } from "./address.ts"

describe("linksIn", () => {
	it("finds the links pasted one a line, in order and each once", () => {
		const text =
			"https://effect.website/docs\nhttps://github.com/Effect-TS/effect\r\nhttps://effect.website/docs\n"
		expect(linksIn(text)).toEqual(["https://effect.website/docs", "https://github.com/Effect-TS/effect"])
	})

	it("takes off the punctuation prose wraps a link in, but not a bracket the link opened", () => {
		const text =
			"See (https://a.example/x), “https://b.example/”. And https://en.wikipedia.org/wiki/Bark_(sound)."
		expect(linksIn(text)).toEqual([
			"https://a.example/x",
			"https://b.example/",
			"https://en.wikipedia.org/wiki/Bark_(sound)",
		])
	})

	it("counts only whole http and https addresses with a host", () => {
		const text =
			"example.com https:// ftp://files.example/a javascript:alert(1) http://localhost:3000/a http://10.0.0.1 https://x"
		expect(linksIn(text)).toEqual(["http://localhost:3000/a", "http://10.0.0.1"])
	})

	it("stops at the most one paste opens", () => {
		const text = Array.from({ length: MAX_PASTED_LINKS + 5 }, (_, i) => `https://e.example/${i}`).join(
			" ",
		)
		expect(linksIn(text)).toHaveLength(MAX_PASTED_LINKS)
	})
})
