import { describe, expect, it } from "vitest"
import { announce, launchMode } from "./headless.ts"

describe("launchMode", () => {
	it("shows a person's run from a terminal", () => {
		const mode = launchMode([], {}, true)
		expect(mode.headless).toBe(false)
		expect(announce(mode)).toContain("--headless")
	})

	it("hides a run from no terminal, as agents and scripts start one", () => {
		expect(launchMode([], {}, false)).toMatchObject({ headless: true, reason: "run from no terminal" })
	})

	it("hides a run an agent starts, even from a terminal", () => {
		expect(launchMode([], { CLAUDECODE: "1" }, true).headless).toBe(true)
		expect(launchMode([], { CI: "true" }, true).headless).toBe(true)
		expect(launchMode([], { CI: "" }, true).headless).toBe(false)
	})

	it("hides a smoke run, a fuzz run too, from a terminal too", () => {
		expect(launchMode(["--smoke"], {}, true)).toMatchObject({ headless: true, args: ["--smoke"] })
		expect(launchMode(["--fuzz", "--seed", "7"], {}, true)).toMatchObject({
			headless: true,
			args: ["--fuzz", "--seed", "7"],
		})
	})

	it("shows any run asked to be visible, and takes the flag out of its arguments", () => {
		expect(launchMode(["--smoke", "--visible"], { CLAUDECODE: "1" }, false)).toMatchObject({
			headless: false,
			args: ["--smoke"],
		})
		expect(launchMode(["--smoke"], { BARK_VISIBLE: "1" }, false).headless).toBe(false)
	})

	it("hides any run asked to be headless", () => {
		expect(launchMode(["https://example.com/", "--headless"], {}, true)).toMatchObject({
			headless: true,
			args: ["https://example.com/"],
		})
		expect(launchMode([], { BARK_HEADLESS: "1" }, true).headless).toBe(true)
	})
})
