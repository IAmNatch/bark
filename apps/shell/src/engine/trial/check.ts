import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"

export const fairPlayDemo = "https://www.ezdrm.com/demonstration-of-shaka-player-security-ezdrm"

// Both hosts visit the same loopback origin. Keep the page self-contained so a packaged
// preview can run outside the checkout, with no server left after the trial exits.
export const serveCheck = (smoke: boolean) => {
	const page = readFileSync(join(import.meta.dirname, "check.html"))
	const server = createServer((request, response) => {
		if (request.url !== "/" && request.url !== "/test?one=1") {
			response.writeHead(404).end()
			return
		}
		response.writeHead(200, {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"Referrer-Policy": "no-referrer",
		})
		response.end(page)
	})
	return new Promise<string>((resolve, reject) => {
		server.once("error", reject)
		server.listen(0, "127.0.0.1", () => {
			const address = server.address()
			if (!address || typeof address === "string") {
				server.close()
				return reject(new Error("No local engine check address"))
			}
			server.unref()
			const url = "http://127.0.0.1:" + address.port + "/"
			console.log("Engine check", url)
			resolve(smoke ? url + "test?one=1#fragment" : url)
		})
	})
}
