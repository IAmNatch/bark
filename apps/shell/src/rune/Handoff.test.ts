import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, onTestFinished } from "vitest"
import { takeHandoff } from "./Handoff.ts"

const folder = () => {
	const dir = mkdtempSync(join(tmpdir(), "bark-handoff-"))
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
	return dir
}

it("only the first launch a restart opened takes the update's frame", () => {
	const dir = folder()
	expect(takeHandoff(undefined).take()).toBeUndefined()
	// A frame a restart kept and then did without.
	writeFileSync(join(dir, "handoff.json"), "{}")
	writeFileSync(join(dir, "held"), "1")
	expect(takeHandoff(dir)).toMatchObject({ opened: false })
	expect(takeHandoff(dir).take()).toBeUndefined()
	// The stand-in opens the new Bark, perhaps before the old one's frame is kept.
	rmSync(join(dir, "handoff.json"))
	writeFileSync(join(dir, "opening"), "")
	const launch = takeHandoff(dir)
	expect(launch.opened).toBe(true)
	expect(launch.take()).toBe(dir)
	expect(launch.take()).toBeUndefined()
})

it("leaves what a restart that went wrong left behind", () => {
	const dir = folder()
	writeFileSync(join(dir, "opening"), "")
	const before = Date.now() / 1000 - 600
	utimesSync(join(dir, "opening"), before, before)
	expect(takeHandoff(dir).opened).toBe(false)
	expect(takeHandoff(dir).take()).toBeUndefined()
})

it("knows a restart called off by its folder going", () => {
	const dir = folder()
	writeFileSync(join(dir, "opening"), "")
	const launch = takeHandoff(dir)
	expect(launch.calledOff()).toBe(false)
	rmSync(dir, { recursive: true })
	expect(launch.calledOff()).toBe(true)
	expect(takeHandoff(dir).calledOff()).toBe(false)
})
