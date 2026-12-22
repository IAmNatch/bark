/**
 * Cookies as both engines give and take them (`CookieDetails`): which host each goes to, and what makes two
 * the same cookie, for Bark's cookie store (`cookie-store.ts`), which both engines' jars are copies of.
 */
import type { CookieDetails } from "@bark/engine"
import { Schema } from "effect"

const hostOf = (url: string) => URL.parse(url)?.hostname ?? ""

/**
 * The host of each cookie that is its host's alone, which a sync asks of the same cookies again and again.
 * Kept with the cookie, so a Private profile's go when it closes.
 */
const hosts = new WeakMap<CookieDetails, string>()

const ownHost = (cookie: CookieDetails) => {
	const known = hosts.get(cookie)
	if (known !== undefined) return known
	const host = hostOf(cookie.url)
	hosts.set(cookie, host)
	return host
}

/** The domain a cookie belongs to, without its dot: its host when it is the host's alone. */
const domainOf = (cookie: CookieDetails) =>
	cookie.domain === undefined
		? ownHost(cookie)
		: cookie.domain.startsWith(".")
			? cookie.domain.slice(1)
			: cookie.domain

/** Whether the cookie goes to `host` on some path: the host's own, or one of its parent domains'. */
export const sendsTo = (host: string, cookie: CookieDetails): boolean => {
	const domain = domainOf(cookie)
	if (domain === "") return false
	return cookie.domain === undefined ? host === domain : host === domain || host.endsWith(`.${domain}`)
}

const cookieKeys = new WeakMap<CookieDetails, string>()

/**
 * What makes a cookie the same cookie: setting one with the same key replaces it. Kept with the cookie: a sync
 * asks it of the same ones at every step.
 */
export const cookieKey = (cookie: CookieDetails) => {
	const known = cookieKeys.get(cookie)
	if (known !== undefined) return known
	const key = `${cookie.name};${cookie.domain === undefined ? "host" : "domain"};${domainOf(cookie)};${cookie.path}`
	cookieKeys.set(cookie, key)
	return key
}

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
