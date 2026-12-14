import { describe, expect, it } from "vitest"
import { linkFromOtherApp, linkInbox } from "./links.ts"

describe("Links from other apps", () => {
	it("wait for the browser, then reach it as they come", () => {
		const inbox = linkInbox()
		inbox.deliver("https://a.example/")
		inbox.deliver("https://b.example/")
		const opened: Array<string> = []
		inbox.take((url) => opened.push(url))
		inbox.deliver("https://c.example/")
		expect(opened).toEqual(["https://a.example/", "https://b.example/", "https://c.example/"])
	})

	it("are web links and web pages on disk, and nothing else", () => {
		expect(linkFromOtherApp("open-url https://a.example/path?q=1")).toBe("https://a.example/path?q=1")
		expect(linkFromOtherApp("open-url javascript:alert(1)")).toBeUndefined()
		expect(linkFromOtherApp("open-url file:///tmp/page.html")).toBeUndefined()
		expect(linkFromOtherApp("open-file /Users/me/My Page.html")).toBe("file:///Users/me/My%20Page.html")
		expect(linkFromOtherApp("open-file relative.html")).toBeUndefined()
		expect(linkFromOtherApp("motion reduce")).toBeUndefined()
	})
})
