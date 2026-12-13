import type { CookieDetails } from "@bark/engine"
import { Effect, Exit } from "effect"
import { describe, expect, it } from "vitest"
import { cookieKey, cookiesForUrl, decodeCookies, missingCookies, sendsTo } from "./cookies.ts"

const cookie = (overrides: Partial<CookieDetails>): CookieDetails => ({
	url: "https://www.example.com/",
	name: "session",
	value: "1",
	path: "/",
	secure: true,
	httpOnly: true,
	sameSite: "lax",
	...overrides,
})

describe("Cookies across engines", () => {
	it("sends a host's cookie to the host alone and a domain's to its subdomains", () => {
		const hostOnly = cookie({})
		const domain = cookie({ domain: ".example.com" })
		expect(sendsTo("www.example.com", hostOnly)).toBe(true)
		expect(sendsTo("app.www.example.com", hostOnly)).toBe(false)
		expect(sendsTo("www.example.com", domain)).toBe(true)
		expect(sendsTo("example.com", domain)).toBe(true)
		expect(sendsTo("notexample.com", domain)).toBe(false)
	})

	it("keeps the URL's cookies on any path", () => {
		const jar = [
			cookie({ path: "/account" }),
			cookie({ name: "other", url: "https://other.com/" }),
			cookie({ name: "parent", domain: ".example.com" }),
		]
		expect(cookiesForUrl(jar, "https://www.example.com/watch").map((each) => each.name)).toEqual([
			"session",
			"parent",
		])
	})

	it("fills only the cookies the other jar lacks", () => {
		const fresh = cookie({ value: "fresh" })
		const stale = cookie({ value: "stale" })
		const extra = cookie({ name: "extra" })
		expect(missingCookies([stale, extra], [fresh])).toEqual([extra])
		expect(cookieKey(cookie({ domain: ".www.example.com" }))).not.toBe(cookieKey(fresh))
	})

	it("reads a native reply whole or fails, never short", async () => {
		expect(await Effect.runPromise(decodeCookies([cookie({})]))).toEqual([cookie({})])
		for (const reply of [[cookie({}), { name: "broken" }], null])
			expect(Exit.isFailure(await Effect.runPromiseExit(decodeCookies(reply)))).toBe(true)
	})
})
