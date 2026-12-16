import { describe, expect, it } from "vitest"
import { PassThrough } from "node:stream"
import { pathToFileURL } from "node:url"
import { followLaunchLinks, linkFromOtherApp, linkInbox } from "./links.ts"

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
		expect(linkFromOtherApp("open-file /Users/me/My Page.html")).toBe(
			pathToFileURL("/Users/me/My Page.html").href,
		)
		expect(linkFromOtherApp("open-file relative.html")).toBeUndefined()
		expect(linkFromOtherApp("motion reduce")).toBeUndefined()
	})
})

describe("Links the launcher heard once the shell had started", () => {
	it("arrive one line each, until the launcher goes", async () => {
		const input = new PassThrough()
		const opened: Array<string> = []
		const lines = followLaunchLinks(input, (url) => opened.push(url))
		const closed = new Promise((resolve) => lines.once("close", resolve))
		input.write("open-url https://late.example/\nopen-url javascript:alert(1)\n")
		input.end("open-file /Users/me/page.html\n")
		await closed
		expect(opened).toEqual(["https://late.example/", pathToFileURL("/Users/me/page.html").href])
	})
})
