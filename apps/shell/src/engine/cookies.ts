/**
 * Cookies as both engines give and take them (`CookieDetails`): which host each goes to, and what makes two
 * the same cookie, for Bark's cookie store (`cookie-store.ts`), which both engines' jars are copies of.
 */
import type { CookieDetails } from "@bark/engine"
import { Schema } from "effect"

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname : "")

/** The domain a cookie belongs to, without its dot: its host when it is the host's alone. */
const domainOf = (cookie: CookieDetails) => cookie.domain?.replace(/^\./, "") ?? hostOf(cookie.url)

/** Whether the cookie goes to `host` on some path: the host's own, or one of its parent domains'. */
export const sendsTo = (host: string, cookie: CookieDetails): boolean => {
	const domain = domainOf(cookie)
	if (domain === "") return false
	return cookie.domain === undefined ? host === domain : host === domain || host.endsWith(`.${domain}`)
}

/** What makes a cookie the same cookie: setting one with the same key replaces it. */
export const cookieKey = (cookie: CookieDetails) =>
	`${cookie.name};${cookie.domain === undefined ? "host" : "domain"};${domainOf(cookie)};${cookie.path}`

/** The cookies of `cookies` that go to the URL's host. */
export const cookiesForUrl = (cookies: ReadonlyArray<CookieDetails>, url: string) => {
	const host = hostOf(url)
	return cookies.filter((cookie) => sendsTo(host, cookie))
}

/** A cookie as both engines give and take it (`CookieDetails`). */
export const Cookie = Schema.Struct({
	url: Schema.String,
	name: Schema.String,
	value: Schema.String,
	domain: Schema.optionalKey(Schema.String),
	path: Schema.String,
	secure: Schema.Boolean,
	httpOnly: Schema.Boolean,
	expirationDate: Schema.optionalKey(Schema.Finite),
	sameSite: Schema.Literals(["unspecified", "no_restriction", "lax", "strict"]),
	partitioned: Schema.optionalKey(Schema.Boolean),
})
/**
 * The cookies in a native reply. A reply that does not read whole fails rather than reading as fewer
 * cookies: a jar read short would make `Fill` replace the cookies it missed.
 *
 * BOUNDARY: the WebKit host's reply to `cookies`.
 */
export const decodeCookies = Schema.decodeUnknownEffect(Schema.Array(Cookie))
