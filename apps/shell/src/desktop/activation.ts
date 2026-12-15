import { Effect } from "effect"
import { createHash, randomBytes } from "node:crypto"
import { once } from "node:events"
import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { connect, createServer } from "node:net"
import { join } from "node:path"

// Each open profile publishes a fresh endpoint. Neither the URL nor a command
// line is written to the profile. The only accepted message is one web link.
// A Linux abstract socket also works with deep profile directories. Endpoint
// names can be enumerated, so authenticate the request with the private token.
const endpoint = (root: string, token: string) => {
	const id = createHash("sha256").update(token).digest("hex").slice(0, 32)
	if (process.platform === "win32") return "\\\\.\\pipe\\bark-links-" + id
	if (process.platform === "linux") return "\0bark-links-" + id
	return join(root, "links-" + id + ".sock")
}
const discovery = (root: string) => join(root, "launch.id")
export const receiveLinks = (root: string, accept: (link: string) => boolean) =>
	Effect.acquireRelease(
		Effect.tryPromise(async () => {
			const id = randomBytes(16).toString("hex")
			const server = createServer((socket) => {
				let text = ""
				socket.setTimeout(3000, () => socket.destroy())
				socket.on("error", () => socket.destroy())
				socket.setEncoding("utf8")
				socket.on("data", (chunk) => {
					text += chunk
					if (text.length > 16384 + id.length + 2) return void socket.destroy()
					if (!text.includes("\n")) return
					socket.pause()
					const link = text.slice(id.length + 1, -1)
					const valid = text.startsWith(id + " ") && text.endsWith("\n") && !/[\r\n]/.test(link)
					socket.end(valid && accept(link) ? "ok" : "invalid")
				})
			})
			const path = endpoint(root, id)
			server.listen(path)
			await once(server, "listening")
			try {
				writeFileSync(discovery(root), id, { mode: 0o600 })
			} catch (error) {
				server.close()
				throw error
			}
			return server
		}),
		(server) =>
			Effect.sync(() => {
				server.close()
				rmSync(discovery(root), { force: true })
			}),
	).pipe(
		Effect.asVoid,
		Effect.catch(() => Effect.logWarning("Could not listen for links from other apps")),
	)

export const forwardLink = async (root: string, link: string) => {
	let id: string
	try {
		id = readFileSync(discovery(root), "utf8")
	} catch {
		return false
	}
	if (!/^[a-f0-9]{32}$/.test(id) || link.length > 16384) return false
	if (/[\r\n]/.test(link)) return false
	return new Promise<boolean>((resolve) => {
		const socket = connect(endpoint(root, id))
		socket.setTimeout(3000, () => socket.destroy())
		socket.on("error", () => resolve(false))
		socket.on("close", () => resolve(false))
		socket.on("connect", () => socket.write(id + " " + link + "\n"))
		let answer = ""
		socket.on("data", (chunk) => {
			answer += chunk
			if (answer.length > 7) socket.destroy()
		})
		socket.on("end", () => resolve(answer === "ok"))
	})
}
