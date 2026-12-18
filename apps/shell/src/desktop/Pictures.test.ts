import { Effect } from "effect"
import { once } from "node:events"
import { createServer, type RequestListener } from "node:http"
import { afterEach, describe, expect, it } from "vitest"
import { pictureBytes } from "./Pictures.ts"

const servers: Array<ReturnType<typeof createServer>> = []
afterEach(async () => {
	for (const server of servers.splice(0)) {
		server.close()
		server.closeAllConnections()
	}
})

const startServer = async (handler: RequestListener) => {
	const server = createServer(handler)
	servers.push(server)
	server.listen(0, "127.0.0.1")
	await once(server, "listening")
	const address = server.address()
	if (!address || typeof address === "string") throw new Error("Expected TCP address")
	return `http://127.0.0.1:${address.port}`
}

describe("pictureBytes", () => {
	it("loads valid image responses as base64 and rejects non-image content types and bad schemes", async () => {
		const payload = Buffer.from("fake-png-bytes")
		const base = await startServer((req, res) => {
			if (req.url === "/img.png") {
				res.writeHead(200, { "content-type": "image/png" })
				res.end(payload)
				return
			}
			if (req.url === "/text") {
				res.writeHead(200, { "content-type": "text/html" })
				res.end("<html>not an image</html>")
				return
			}
			res.writeHead(404)
			res.end()
		})
		const ok = await Effect.runPromise(pictureBytes(`${base}/img.png`))
		expect(ok).toBe(payload.toString("base64"))
		expect(await Effect.runPromise(Effect.isFailure(pictureBytes(`${base}/text`)))).toBe(true)
		expect(await Effect.runPromise(Effect.isFailure(pictureBytes("file:///etc/passwd")))).toBe(true)
		expect(
			await Effect.runPromise(Effect.isFailure(pictureBytes("https://user:pass@example.com/a.png"))),
		).toBe(true)
	})

	it("follows valid redirects, rejects unsafe or excessive redirects, and caps streamed bodies", async () => {
		const payload = Buffer.from("redirected-png")
		const base = await startServer((req, res) => {
			if (req.url === "/hop") {
				res.writeHead(302, { location: "/final.png" })
				res.end()
				return
			}
			if (req.url === "/final.png") {
				res.writeHead(200, { "content-type": "image/png" })
				res.end(payload)
				return
			}
			if (req.url === "/bad-scheme") {
				res.writeHead(302, { location: "file:///etc/passwd" })
				res.end()
				return
			}
			if (req.url === "/bad-creds") {
				res.writeHead(302, { location: "http://user:pass@127.0.0.1/final.png" })
				res.end()
				return
			}
			if (req.url === "/loop") {
				res.writeHead(302, { location: "/loop" })
				res.end()
				return
			}
			if (req.url === "/huge") {
				// Stream >8 MiB without Content-Length to exercise the streaming size cap.
				res.writeHead(200, { "content-type": "image/png" })
				const chunk = Buffer.alloc(1024 * 1024, 1)
				for (let i = 0; i < 9; i++) res.write(chunk)
				res.end()
				return
			}
			res.writeHead(404)
			res.end()
		})
		expect(await Effect.runPromise(pictureBytes(`${base}/hop`))).toBe(payload.toString("base64"))
		expect(await Effect.runPromise(Effect.isFailure(pictureBytes(`${base}/bad-scheme`)))).toBe(true)
		expect(await Effect.runPromise(Effect.isFailure(pictureBytes(`${base}/bad-creds`)))).toBe(true)
		expect(await Effect.runPromise(Effect.isFailure(pictureBytes(`${base}/loop`)))).toBe(true)
		expect(await Effect.runPromise(Effect.isFailure(pictureBytes(`${base}/huge`)))).toBe(true)
	})
})
