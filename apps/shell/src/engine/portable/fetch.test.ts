import type { CookieDetails } from "@bark/engine"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { cookiesForUrl } from "../cookies.ts"
import { cookieHeader, sessionFetch } from "./fetch.ts"

const cookie = (over: Partial<CookieDetails> & Pick<CookieDetails, "name" | "url">): CookieDetails => ({
	value: "v",
	path: "/",
	secure: false,
	httpOnly: false,
	sameSite: "lax",
	...over,
})

const jar = [
	cookie({ name: "sid", value: "1", url: "https://mail.example.com/", domain: ".example.com" }),
	cookie({ name: "pref", value: "2", url: "https://mail.example.com/", path: "/mail" }),
	cookie({ name: "safe", value: "3", url: "https://mail.example.com/", secure: true }),
	cookie({ name: "old", value: "4", url: "https://mail.example.com/", expirationDate: 1 }),
	cookie({ name: "cdn", value: "5", url: "https://cdn.other.net/" }),
]
const cookiesFor = (url: string) => Effect.succeed(cookiesForUrl(jar, url))

describe("cookieHeader", () => {
	it("sends what a browser would: matching path, Secure only over https, nothing expired", () => {
		const at = (url: string) => cookieHeader(cookiesForUrl(jar, url), new URL(url))
		expect(at("https://mail.example.com/mail/inbox")).toBe("sid=1; pref=2; safe=3")
		expect(at("https://mail.example.com/mailbox")).toBe("sid=1; safe=3")
		expect(at("http://mail.example.com/")).toBe("sid=1")
		expect(at("https://elsewhere.org/")).toBeUndefined()
	})
})

describe("sessionFetch", () => {
	it("fetches with the profile's cookies and gives each redirect hop only its own host's", async () => {
		const asked: Array<[string, string | undefined]> = []
		const request = async (url: string, init: RequestInit) => {
			// SAFETY: sessionFetch only ever passes a plain header record.
			asked.push([url, (init.headers as Record<string, string>).cookie])
			if (url === "https://mail.example.com/favicon.ico")
				return new Response(null, {
					status: 302,
					headers: { location: "https://cdn.other.net/icon.png" },
				})
			return new Response("png", { headers: { "content-type": "image/png" } })
		}
		const response = await Effect.runPromise(
			sessionFetch(cookiesFor, request)("https://mail.example.com/favicon.ico"),
		)
		expect(await response.text()).toBe("png")
		expect(asked).toEqual([
			["https://mail.example.com/favicon.ico", "sid=1; safe=3"],
			["https://cdn.other.net/icon.png", "cdn=5"],
		])
	})

	it("refuses an address that is not on the web, and a redirect loop", async () => {
		const loop = async (url: string) =>
			new Response(null, { status: 301, headers: { location: url + "x" } })
		const run = (url: string) => Effect.runPromise(Effect.flip(sessionFetch(cookiesFor, loop)(url)))
		expect((await run("file:///etc/hosts")).cause).toMatch(/Not a web address/)
		expect((await run("https://example.com/a")).cause).toBe("Too many redirects")
	})
})
