import { expect, test } from "vitest"
import worker from "./index.ts"

const address = "https://site.example/rune/abc/bark_bg.wasm"

/** The Worker over a site with these files, for a browser that accepts `encodings`. */
const get = (files: Record<string, string>, encodings: string, headers: Record<string, string> = {}) => {
	const ASSETS = {
		fetch: async (input: RequestInfo | URL) => {
			const request = new Request(input)
			const body = files[new URL(request.url).pathname]
			if (body === undefined) return new Response("no such page", { status: 404 })
			const kept = { etag: `"${body}"`, "cache-control": "immutable" }
			if (request.headers.get("if-none-match") === kept.etag)
				return new Response(null, { status: 304, headers: kept })
			return new Response(body, { headers: { ...kept, "content-type": "application/octet-stream" } })
		},
	}
	return worker.fetch(new Request(address, { headers: { ...headers, "accept-encoding": encodings } }), {
		ASSETS,
	})
}

const both = { "/rune/abc/bark_bg.wasm": "plain", "/rune/abc/bark_bg.wasm.br": "packed" }

test("a browser that takes Brotli gets the packed copy, as Wasm, with the file's caching", async () => {
	const response = await get(both, "gzip, deflate, br, zstd")
	expect(await response.text()).toBe("packed")
	expect(Object.fromEntries(response.headers)).toMatchObject({
		"content-type": "application/wasm",
		"content-encoding": "br",
		"cache-control": "immutable",
		vary: "accept-encoding",
	})
})

test("a browser that does not take Brotli gets the plain file", async () => {
	const response = await get(both, "gzip")
	expect(await response.text()).toBe("plain")
	expect(response.headers.get("content-encoding")).toBeNull()
})

test("the plain file is sent when the build left no packed copy", async () => {
	const response = await get({ "/rune/abc/bark_bg.wasm": "plain" }, "br")
	expect(await response.text()).toBe("plain")
})

test("a renderer from an earlier build is a 404, not an empty Wasm", async () => {
	expect((await get({}, "br")).status).toBe(404)
})

test("a browser that already has the packed copy is told so", async () => {
	const response = await get(both, "br", { "if-none-match": '"packed"' })
	expect(response.status).toBe(304)
	expect(await response.text()).toBe("")
})
