import assert from "node:assert/strict"
import { Effect, Queue, Schedule } from "effect"
import { TestShell, testShell } from "../test-shell.ts"
import { sidebar } from "./fixture.ts"
import { offscreenInput } from "./offscreen.ts"
import { mountShell } from "./Shell.ts"
import type { Patch } from "./Host.ts"

// A pinned extension's button, pressed through Rune's own hit testing in each address bar, tells the shell
// where it is: the extension's popup hangs from that box, and one Rune had no box for hung from the
// window's corner.
export const extensionAnchors = (binary: string, size: { width: number; height: number }) =>
	Effect.gen(function* () {
		const shell = yield* TestShell
		const patches = yield* Queue.unbounded<Patch>()
		const input = yield* mountShell((p) => Queue.offerUnsafe(patches, p))
		const probe = offscreenInput(binary)
		probe.update(yield* Queue.take(patches))
		const buttons = []
		const extension = { id: "popup-check", name: "Popup Check", version: "1", pinned: true }
		for (const addressBar of ["Sidebar", "TopBar"] as const) {
			yield* shell.state({ ...sidebar(3), addressBar, extensions: [extension] })
			const patch = yield* Queue.take(patches)
			probe.update(patch)
			const button = patch.put.find((item) => item.attrs.class?.split(" ").includes("extension-action"))
			assert.ok(button, `the extension's button in the ${addressBar} address bar`)
			const hit = probe.click(button.id, size)
			assert.ok(hit.rect, `Rune said where the ${addressBar} button is`)
			shell.sent.length = 0
			input(hit)
			const activate = yield* Effect.sync(() =>
				shell.sent.find((c) => c._tag === "ActivateExtension"),
			).pipe(Effect.repeat({ schedule: Schedule.spaced(5), until: (found) => found !== undefined }))
			assert.ok(activate?._tag === "ActivateExtension")
			const [x, y, width, height] = hit.rect
			assert.deepEqual(activate.anchor, { x, y, width, height }, addressBar)
			assert.ok(
				width > 0 && height > 0 && (x > 0 || y > 0),
				`${addressBar}: ${JSON.stringify(activate.anchor)}`,
			)
			assert.equal(activate.alignment, addressBar === "Sidebar" ? "bottom right" : "bottom left")
			buttons.push({ place: addressBar, action: activate })
		}
		return buttons
	}).pipe(Effect.scoped, Effect.provide(testShell()), Effect.timeout("10 seconds"))
