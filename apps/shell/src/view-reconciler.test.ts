import { describe, expect, it } from "vitest"
import { layerOrder } from "./view-reconciler.ts"

const layers = { ui: "ui", overlay: "overlay", background: [], shown: ["tab"], capturing: [] }

describe("layerOrder", () => {
	it("puts an extension's popup over the pages", () => {
		expect(layerOrder({ ...layers, overlayShown: false, popup: "popup" })).toEqual([
			"overlay",
			"ui",
			"tab",
			"popup",
		])
	})

	it("keeps the command palette, and whatever else the overlay shows, over an extension's popup", () => {
		expect(layerOrder({ ...layers, overlayShown: true, popup: "popup", peek: "peek" })).toEqual([
			"ui",
			"tab",
			"popup",
			"overlay",
			"peek",
		])
	})
})
