import { expect, it } from "vitest"
import { makePublishLoop } from "./state-publisher.ts"

it("finishes a snapshot before coalescing nested requests into one more delivery", () => {
	const events: string[] = []
	const publish = makePublishLoop(
		() => false,
		() => {
			events.push("start")
			if (events.length === 1) {
				publish()
				publish()
			}
			events.push("end")
		},
	)
	publish()
	expect(events).toEqual(["start", "end", "start", "end"])
})

it("stops a pending delivery when a listener tears down the window", () => {
	let closing = false
	let deliveries = 0
	const publish = makePublishLoop(
		() => closing,
		() => {
			deliveries++
			publish()
			closing = true
		},
	)
	publish()
	publish()
	expect(deliveries).toBe(1)
})

it("releases the publisher if a listener throws", () => {
	let deliveries = 0
	const publish = makePublishLoop(
		() => false,
		() => {
			if (++deliveries === 1) throw new Error("listener failed")
		},
	)
	expect(publish).toThrow("listener failed")
	publish()
	expect(deliveries).toBe(2)
})
