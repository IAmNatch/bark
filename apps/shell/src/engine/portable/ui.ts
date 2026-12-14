/**
 * The browser's own UI on a portable host (`UiHost`): views its chrome draws, the UI's build they load,
 * what the UI's scheme serves them, and what they say to the browser.
 */
import { Effect, FiberSet, Layer, Stream } from "effect"
import { UiHost } from "@bark/engine"
import { ChromeTransport, Event } from "./transport.ts"
import { PortableViews } from "./views.ts"

export const portableUi = Layer.effect(
	UiHost,
	Effect.gen(function* () {
		const chrome = yield* ChromeTransport
		const views = yield* PortableViews
		const runFork = yield* FiberSet.makeRuntime()
		const resources = new Map<string, (request: Request) => Effect.Effect<Response>>()
		const serve = ({ id, url }: Extract<Event, { _tag: "Resource" }>) => {
			const address = new URL(url)
			const resource = resources.get(address.protocol.slice(0, -1))
			const missing = () => chrome.send({ op: "resource", id, data: "", mime: "" })
			if (!resource) return missing()
			runFork(
				Effect.gen(function* () {
					const response = yield* resource(new Request(address))
					if (!response.ok) return missing()
					const bytes = yield* Effect.promise(() => response.arrayBuffer())
					chrome.send({
						op: "resource",
						id,
						mime: response.headers.get("content-type") ?? "application/octet-stream",
						data: Buffer.from(bytes).toString("base64"),
					})
				}).pipe(Effect.catchCause(() => Effect.sync(missing))),
			)
		}
		const stop = chrome.listen((event) => {
			if (event._tag === "Resource") serve(event)
		})
		yield* Effect.addFinalizer(() => Effect.sync(stop))
		return UiHost.of({
			createUiView: (role) => views.create({ role }),
			loadUi: (view, query = {}) => {
				const id = view.page.id
				views.entry(id)?.later(() => chrome.send({ op: "ui", id, query }))
			},
			serveUi: (scheme, handler) => resources.set(scheme, handler),
			messages: (channel) =>
				views.messages.stream.pipe(
					Stream.filter((event) => event.channel === channel),
					Stream.map((event) => event.message),
				),
		})
	}),
)
