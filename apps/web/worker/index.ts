/**
 * Sends the renderer's Wasm as Brotli made at its strongest during the build (`scripts/rune.ts`). Cloudflare
 * compresses files as they are asked for, in a hurry, and that download is most of a first visit.
 * Only the Wasm comes through here (`run_worker_first` in `wrangler.jsonc`): the rest is served as it is.
 */
interface Env {
	readonly ASSETS: Pick<Fetcher, "fetch">
}

export default {
	async fetch(request, env) {
		// Cloudflare puts its own Accept-Encoding on the request, and keeps the browser's beside it.
		const accepts = request.cf?.clientAcceptEncoding ?? request.headers.get("accept-encoding") ?? ""
		if (!/\bbr\b/.test(accepts)) return env.ASSETS.fetch(request)
		const packed = await env.ASSETS.fetch(new Request(request.url + ".br", request))
		if (packed.status === 404) return env.ASSETS.fetch(request)
		const headers = new Headers(packed.headers)
		headers.set("content-type", "application/wasm")
		headers.set("vary", "accept-encoding")
		if (packed.status === 200) headers.set("content-encoding", "br")
		return new Response(packed.body, { status: packed.status, headers, encodeBody: "manual" })
	},
} satisfies ExportedHandler<Env>
