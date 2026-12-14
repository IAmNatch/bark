import { Effect, Layer } from "effect"
import { expect, it, vi } from "vitest"
import { Channel } from "@bark/protocol/channels"
import { memoryEngine } from "./memory.ts"
import { ChromeTransport, PageTransport } from "./transport.ts"
import { PortableHost, PortableViews } from "./views.ts"

it("keeps two independent transports isolated even when the overlay is created first", async () => {
	const pages = memoryEngine()
	const chrome = memoryEngine()
	const request = vi.fn(pages.transport.request)
	const host = PortableViews.layer.pipe(
		Layer.provide(
			Layer.mergeAll(
				Layer.succeed(PageTransport, { ...pages.transport, request }),
				Layer.succeed(ChromeTransport, chrome.transport),
				Layer.succeed(PortableHost, { root: ".", persistent: false, idStep: 1 }),
			),
		),
	)
	await Effect.runPromise(
		Effect.gen(function* () {
			const views = yield* PortableViews
			const overlay = views.create({ role: "overlay" }).page
			const tab = views.create("work", { store: "site-store" }).page
			const main = views.create({ role: "main" }).page
			overlay.send(Channel.state, { private: true })
			expect(pages.commands).toEqual([
				{ op: "create", id: tab.id, profile: "work", store: "site-store" },
			])
			expect(chrome.commands).toEqual([
				{ op: "createUi", id: overlay.id, role: "overlay" },
				{ op: "createUi", id: main.id, role: "main" },
				{ op: "message", id: overlay.id, channel: Channel.state, payload: { private: true } },
			])
			chrome.emit({ _tag: "Title", id: tab.id, title: "wrong transport" })
			pages.emit({ _tag: "Title", id: main.id, title: "wrong transport" })
			expect(tab.title()).toBe("")
			expect(main.title()).toBe("")
			pages.emit({ _tag: "Title", id: tab.id, title: "Document" })
			expect(tab.title()).toBe("Document")
			chrome.emit({ _tag: "Commit", id: main.id, url: "about:blank", pid: 42 })
			pages.emit({ _tag: "Crash", id: main.id })
			expect(main.processId?.()).toBe(42)
			chrome.emit({ _tag: "Crash", id: main.id })
			expect(main.processId?.()).toBeUndefined()
			yield* Effect.flip(overlay.run("1"))
			expect(request).not.toHaveBeenCalled()
		}).pipe(Effect.provide(host)),
	)
	for (const side of [chrome, pages]) {
		expect(side.live.size).toBe(0)
		expect(side.subscriberCount()).toBe(0)
	}
})
