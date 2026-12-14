import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"

export const fairPlayDemo = "https://www.ezdrm.com/demonstration-of-shaka-player-security-ezdrm"

/** A small file the check site sends to be kept, not shown, for the smoke tests to find in Downloads. */
export const CHECK_FILE = {
	path: "/download/bark-check.txt",
	name: "bark-check.txt",
	content: "Bark engine check download\n",
} as const

/** A page of the check site that asks who is there (HTTP Basic), for the smoke tests to sign in to. */
export const CHECK_SIGN_IN = {
	path: "/auth",
	realm: "Bark check",
	username: "bark",
	password: "rune",
	heading: "Signed in",
} as const

/**
 * A page of the check site for a link to open in another tab. Its title is its own, so the smoke tests
 * still find the check site's tab by name.
 */
export const CHECK_LINK = { path: "/opened", heading: "Opened by a link" } as const

// Both hosts visit the same loopback origin. Keep the page self-contained so a packaged
// preview can run outside the checkout, with no server left after the trial exits.
export const serveCheck = (smoke: boolean) => {
	const page = readFileSync(join(import.meta.dirname, "check.html"))
	const server = createServer((request, response) => {
		if (request.url === CHECK_FILE.path) {
			response.writeHead(200, {
				"Content-Type": "text/plain; charset=utf-8",
				"Content-Length": Buffer.byteLength(CHECK_FILE.content),
				"Content-Disposition": `attachment; filename="${CHECK_FILE.name}"`,
				"Cache-Control": "no-store",
			})
			response.end(CHECK_FILE.content)
			return
		}
		if (request.url === CHECK_SIGN_IN.path) {
			const { username, password, realm, heading } = CHECK_SIGN_IN
			const known = "Basic " + Buffer.from(username + ":" + password).toString("base64")
			if (request.headers.authorization !== known) {
				response.writeHead(401, {
					"WWW-Authenticate": `Basic realm="${realm}"`,
					"Content-Type": "text/html; charset=utf-8",
					"Cache-Control": "no-store",
				})
				response.end("<h1>Not signed in</h1>")
				return
			}
			response.writeHead(200, {
				"Content-Type": "text/html; charset=utf-8",
				"Cache-Control": "no-store",
			})
			response.end(`<title>${heading}</title><h1>${heading}</h1>`)
			return
		}
		if (request.url === CHECK_LINK.path) {
			response.writeHead(200, {
				"Content-Type": "text/html; charset=utf-8",
				"Cache-Control": "no-store",
			})
			response.end(`<title>${CHECK_LINK.heading}</title><h1>${CHECK_LINK.heading}</h1>`)
			return
		}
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
