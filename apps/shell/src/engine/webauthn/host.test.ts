import { describe, expect, it } from "vitest"
import { securityKeyDevice, securityKeys } from "./host.ts"

const origin = "https://signin.aws.amazon.com"
describe("security key requests", () => {
	it("rejects untrusted origins, malformed messages and oversized requests before invoking USB", async () => {
		const reader = securityKeys(securityKeyDevice(), async () => "unexpected")
		for (const site of [
			"null",
			"http://example.org",
			"https://example.org/other",
			"https://user@site.org",
			"file:///tmp/test",
		]) {
			expect(await reader.request(site, "request")).toBe("null")
		}
		expect(await reader.request(origin, { origin })).toBe("null")
		expect(await reader.request(origin, "x".repeat(262145))).toBe("null")
	})
	it("isolates concurrent pages and drops a late result after navigation", async () => {
		const delayed = Promise.withResolvers<string>()
		let deviceSignal: AbortSignal | undefined
		const device = securityKeyDevice()
		const a = securityKeys(device, (_site, _request, signal) => {
			deviceSignal = signal
			return delayed.promise
		})
		const b = securityKeys(device, async (site, request) => site + request)
		const pending = a.request(origin, "one")
		expect(await b.request(origin, "two")).toBe("null")
		b.cancel()
		expect(deviceSignal?.aborted).toBe(false)
		a.cancel()
		expect(deviceSignal?.aborted).toBe(true)
		delayed.resolve("late credential")
		expect(await pending).toBe("null")
		expect(await b.request(origin, "three")).toBe(origin + "three")
	})
	it("cancels the native prompt when the document aborts and allows retry", async () => {
		const reader = securityKeys(securityKeyDevice(), (_site, request, signal) =>
			request === "retry"
				? Promise.resolve("ok")
				: new Promise((resolve) => signal.addEventListener("abort", () => resolve("null"))),
		)
		const first = reader.request(origin, "one")
		await reader.request(origin, "")
		expect(await first).toBe("null")
		expect(await reader.request(origin, "retry")).toBe("ok")
	})
})
