import { capsuleMaterial } from "@bark/ui/rune/BarkDesign"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
import { encodeChromeCommand, encodeHostCommand } from "./HostCommands.ts"

it("encodes valid Rune host and chrome commands to JSON", () => {
	expect(JSON.parse(encodeHostCommand({ op: "scheme", id: 1, dark: true })!)).toEqual({
		op: "scheme",
		id: 1,
		dark: true,
	})
	expect(
		JSON.parse(
			encodeHostCommand({
				op: "linkPreview",
				id: 1,
				lead: "Open ",
				emphasis: "https://example.com",
				trail: " in Peek",
				fill: "#121212",
				x: 10,
				y: 20,
				width: 300,
				height: 200,
			})!,
		),
	).toMatchObject({ op: "linkPreview", id: 1, emphasis: "https://example.com" })
	expect(JSON.parse(encodeChromeCommand({ op: "show", id: 2 })!)).toEqual({ op: "show", id: 2 })
})

it("rejects malformed host and chrome commands instead of writing them", () => {
	const errors: unknown[] = []
	const original = console.error
	console.error = (...args: unknown[]) => errors.push(args)
	try {
		expect(encodeHostCommand({ op: "scheme", id: 1.5, dark: true })).toBeUndefined()
		expect(encodeChromeCommand({ op: "show", id: Number.NaN })).toBeUndefined()
	} finally {
		console.error = original
	}
	expect(errors).toHaveLength(2)
})

it("carries Tessera’s glass capsules to AppKit and leaves dismissal commands plain", () => {
	const toast = { op: "toast", id: 1, overlay: 2 } as const
	const preview = { op: "linkPreview", id: 1 } as const
	for (const command of [
		{ ...toast, material: capsuleMaterial("bark.toastPill") },
		{ ...preview, material: capsuleMaterial("bark.linkCapsule") },
	]) {
		expect(JSON.parse(encodeHostCommand(command)!)).toMatchObject({ material: "glass" })
	}
	expect(JSON.parse(encodeHostCommand(toast)!)).toEqual(toast)
	expect(JSON.parse(encodeHostCommand(preview)!)).toEqual(preview)
})

it.runIf(process.platform === "darwin")(
	"resizes native glass and switches to accessible fills in place",
	() => {
		const dir = mkdtempSync(join(tmpdir(), "bark-pill-"))
		try {
			const program = join(dir, "check")
			const rune = join(import.meta.dirname, "../../../ui/native/rune")
			execFileSync("swiftc", [
				"-parse-as-library",
				join(rune, "GlassPill.swift"),
				join(rune, "tests/GlassPillCheck.swift"),
				"-o",
				program,
			])
			execFileSync(program)
		} finally {
			rmSync(dir, { recursive: true, force: true })
		}
	},
	30000,
)
