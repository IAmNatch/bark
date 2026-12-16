import { Effect } from "effect"
import { RequestFailed } from "../engine/portable/transport.ts"

const LIMIT = 8 * 1024 * 1024
/** A media session supplies only a URL. Never forward cookies, credentials or profile headers. */
export const pictureBytes = (address: string) =>
	Effect.tryPromise({
		try: async (signal) => {
			const url = new URL(address)
			if (!["https:", "http:"].includes(url.protocol) || url.username || url.password)
				throw new Error("Invalid artwork URL")
			const response = await fetch(url, { headers: { Accept: "image/*" }, credentials: "omit", signal })
			const reader = response.body?.getReader()
			if (!reader) throw new Error("No artwork")
			try {
				if (!response.ok || Number(response.headers.get("content-length")) > LIMIT)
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
