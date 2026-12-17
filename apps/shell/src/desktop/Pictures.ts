import { Effect } from "effect"
import { RequestFailed } from "../engine/portable/transport.ts"

const LIMIT = 8 * 1024 * 1024
const MAX_REDIRECTS = 5
const isWebAddress = (address: string) => {
	const url = URL.parse(address)
	return (
		url !== null &&
		(url.protocol === "https:" || url.protocol === "http:") &&
		url.hostname !== "" &&
		!url.username &&
		!url.password
	)
}
const isRedirect = (status: number) =>
	status === 301 || status === 302 || status === 303 || status === 307 || status === 308
/** A media session supplies only a URL. Never forward cookies, credentials or profile headers. */
export const pictureBytes = (address: string) =>
	Effect.tryPromise({
		try: async (signal) => {
			let current = address
			let response: Response | undefined
			for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
				if (!isWebAddress(current)) throw new Error("Invalid artwork URL")
				const next = await fetch(current, {
					headers: { Accept: "image/*" },
					credentials: "omit",
					redirect: "manual",
					signal,
				})
				if (isRedirect(next.status)) {
					await next.body?.cancel()
					const location = next.headers.get("location")
					if (!location || hops === MAX_REDIRECTS) throw new Error("Invalid artwork redirect")
					const resolved = URL.parse(location, current)
					if (!resolved || !isWebAddress(resolved.href)) throw new Error("Invalid artwork redirect")
					current = resolved.href
					continue
				}
				response = next
				break
			}
			if (!response) throw new Error("Artwork unavailable")
			const reader = response.body?.getReader()
			if (!reader) throw new Error("No artwork")
			try {
				const contentType = (response.headers.get("content-type") ?? "").toLowerCase()
				if (
					!response.ok ||
					!contentType.startsWith("image/") ||
					Number(response.headers.get("content-length")) > LIMIT
				)
					throw new Error("Artwork unavailable")
				let length = 0
				const chunks: Uint8Array[] = []
				while (true) {
					const chunk = await reader.read()
					if (chunk.done) break
					length += chunk.value.byteLength
					if (length > LIMIT) throw new Error("Artwork too large")
					chunks.push(chunk.value)
				}
				return Buffer.concat(chunks).toString("base64")
			} finally {
				await reader.cancel()
			}
		},
		catch: () => new RequestFailed({ cause: "Could not load artwork" }),
	})
