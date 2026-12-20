import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, onTestFinished } from "vitest"
import { takeHandoff } from "./Handoff.ts"

it("only the first launch with a visible stand-in takes the update frame", () => {
	const dir = mkdtempSync(join(tmpdir(), "bark-handoff-"))
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
	expect(takeHandoff(undefined).take()).toBeUndefined()
	writeFileSync(join(dir, "handoff.json"), "{}")
	expect(takeHandoff(dir).take()).toBeUndefined()
	writeFileSync(join(dir, "held"), "1")
	const launch = takeHandoff(dir)
	expect(launch.take()).toBe(dir)
	expect(launch.take()).toBeUndefined()
	rmSync(join(dir, "handoff.json"))
	expect(takeHandoff(dir).take()).toBeUndefined()
})
