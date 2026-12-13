import { expect, it, vi } from "vitest"
import { testBrowser } from "../test-shell.ts"
import type { Patch } from "./Host.ts"
import { documentFixture } from "./fixture.ts"

it.each(["onboarding", "reveal"])("clears the intro when the palette interrupts %s", async (stage) => {
	const { doc, patches, state, controls } = documentFixture("view=overlay", {
		...testBrowser,
		overlay: { _tag: "Intro", onboarding: true },
	})
	const intro = () =>
		patches
			.flatMap((line) => {
				const patch: Patch = JSON.parse(line)
				return patch.put
			})
			.findLast((item) => item.attrs.phase)
	const mask = () =>
		controls.map((line) => JSON.parse(line)).findLast((cmd) => cmd.action === "introPhase")?.data
	try {
		await vi.waitFor(() => expect(doc.introPhase()).toBe("Covering"))
		doc.input({ kind: "keydown", value: "Escape", id: 0 })
		await vi.waitFor(() => expect(doc.find("Get Started")).toBeDefined())
		if (stage === "reveal") {
			state(testBrowser)
			await vi.waitFor(() => expect(mask()).toBe("Opening"))
		}
		state({ ...testBrowser, overlay: { _tag: "Palette", mode: "NewTab" } })
		await vi.waitFor(() => {
			expect(doc.find("Search or enter URL")).toBeDefined()
			expect(mask()).toBe("")
			expect(intro()?.attrs.hidden).toBe("1")
		})
		// Dismiss before the old intro's exit timer fires. It must not reappear.
		state(testBrowser)
		await vi.waitFor(() => expect(doc.find("Search or enter URL")).toBeUndefined())
		expect(intro()?.attrs.hidden).toBe("1")
	} finally {
		doc.dispose()
	}
})
