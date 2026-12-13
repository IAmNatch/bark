/**
 * Cookies as both engines give and take them (`CookieDetails`), for carrying a site's sign-in from one to
 * the other when both share the window (`electron/hybrid.ts`). Tested with in-memory jars, without either engine.
 */
import type { CookieDetails, Session } from "@bark/engine"
import { Effect, Option, Schema } from "effect"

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

/** The cookies of `from` that `into` has none of the same key of: to fill gaps without replacing. */
export const missingCookies = (
	from: ReadonlyArray<CookieDetails>,
	into: ReadonlyArray<CookieDetails>,
): ReadonlyArray<CookieDetails> => {
	const present = new Set(into.map(cookieKey))
	return from.filter((cookie) => !present.has(cookieKey(cookie)))
}

const Cookie = Schema.Struct({
	url: Schema.String,
	name: Schema.String,
	value: Schema.String,
	domain: Schema.optionalKey(Schema.String),
	path: Schema.String,
	secure: Schema.Boolean,
	httpOnly: Schema.Boolean,
	expirationDate: Schema.optionalKey(Schema.Finite),
	sameSite: Schema.Literals(["unspecified", "no_restriction", "lax", "strict"]),
})
const decodeCookie = Schema.decodeUnknownOption(Cookie)

/**
 * The cookies in a native reply, leaving out any that do not read as one.
 *
 * BOUNDARY: the WebKit host's reply to `cookies`.
 */
export const decodeCookies = (value: unknown): ReadonlyArray<CookieDetails> =>
	Array.isArray(value) ? value.flatMap((each) => Option.toArray(decodeCookie(each))) : []

/**
 * Copies the cookies the URL's host would get from `from` into `into`: every one, replacing those `into`
 * has (`Replace`), or only those it has none of (`Fill`).
 */
export const carryCookies = (
	from: Pick<Session, "cookiesFor">,
	into: Pick<Session, "cookiesFor" | "setCookie">,
	url: string,
	mode: "Replace" | "Fill",
) =>
	Effect.gen(function* () {
		const carried = yield* from.cookiesFor(url)
		const set = mode === "Replace" ? carried : missingCookies(carried, yield* into.cookiesFor(url))
		// An engine may refuse one, such as Chromium a `__Host-` cookie it judges invalid: the rest still go.
		yield* Effect.forEach(
			set,
			(cookie) =>
				into
					.setCookie(cookie)
					.pipe(
						Effect.catch((error) =>
							Effect.logDebug("Could not carry a cookie", cookie.name, error),
						),
					),
			{ concurrency: 8, discard: true },
		)
	})
