/**
 * A portable session's `fetch`: a request as the profile's pages would make it, with its cookies. The
 * native host keeps the cookies, so they are read from it (`cookiesFor`) and sent by hand. Redirects are
 * followed here, one hop at a time, so each host only ever sees its own cookies.
 */
import type { CookieDetails } from "@bark/engine"
import { SessionFailed } from "@bark/engine"
import { Effect } from "effect"

const HOPS = 5
const TIMEOUT = 15_000

/** Whether a cookie is sent with a request for `url`: its path, `Secure` and expiry, as a browser checks them. */
const sends = (cookie: CookieDetails, url: URL, now: number) => {
	if (cookie.secure && url.protocol !== "https:") return false
	if (cookie.expirationDate !== undefined && cookie.expirationDate * 1000 <= now) return false
	const path = cookie.path || "/"
	return (
		url.pathname === path ||
		(url.pathname.startsWith(path) && (path.endsWith("/") || url.pathname[path.length] === "/"))
	)
}

/** The `Cookie` header for `url` from cookies already matched to its host, or `undefined` for none. */
export const cookieHeader = (cookies: ReadonlyArray<CookieDetails>, url: URL, now = Date.now()) => {
	const sent = cookies.filter((cookie) => sends(cookie, url, now))
	return sent.length === 0 ? undefined : sent.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ")
}

export const sessionFetch =
	(
		cookiesFor: (url: string) => Effect.Effect<ReadonlyArray<CookieDetails>, SessionFailed>,
		request: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init),
	) =>
	(address: string): Effect.Effect<Response, SessionFailed> =>
		Effect.gen(function* () {
			let url = new URL(address)
			for (let hop = 0; hop <= HOPS; hop++) {
				if (url.protocol !== "https:" && url.protocol !== "http:")
					return yield* new SessionFailed({ cause: `Not a web address: ${url.protocol}` })
				const cookie = cookieHeader(yield* cookiesFor(url.href), url)
				const at = url.href
				const response = yield* Effect.tryPromise({
					try: () =>
						request(at, {
							redirect: "manual",
							headers: cookie === undefined ? {} : { cookie },
							signal: AbortSignal.timeout(TIMEOUT),
						}),
					catch: (cause) => new SessionFailed({ cause }),
				})
				const next = response.headers.get("location")
				if (response.status < 300 || response.status >= 400 || next === null) return response
				url = new URL(next, url)
			}
			return yield* new SessionFailed({ cause: "Too many redirects" })
		})
