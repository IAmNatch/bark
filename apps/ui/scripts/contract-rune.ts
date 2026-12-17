/**
 * Writes the native host's `contract.rs` from `src/rune/native-contract.ts` and its `wire_fixtures.txt` from
 * `src/rune/Wire.ts` (`bun run contract:rune`), or with
 * `--check` (`bun run typecheck`) fails when:
 *
 * - `contract.rs` is not what the registry writes, or `wire_fixtures.txt` what `Wire.ts` writes;
 * - a Rust source checks a class by a literal (`class("…")`) instead of by `cls::…`, which the registry does
 *   not know of;
 * - a class in the registry is one no component writes any more, which the native host would wait for in vain.
 */
import { readdirSync } from "node:fs"
import { NativeClass } from "../src/rune/native-contract.ts"
import { renderRustContract } from "../src/rune/native-contract-rust.ts"
import { wireFixtures } from "../src/rune/Wire.ts"

const native = new URL("../native/rune/src/", import.meta.url)
const contract = new URL("contract.rs", native)
const fixtures = new URL("wire_fixtures.txt", native)

if (!process.argv.includes("--check")) {
	await Bun.write(contract, renderRustContract())
	await Bun.write(fixtures, wireFixtures())
	process.exit(0)
}

const problems: string[] = []
if ((await Bun.file(contract).text()) !== renderRustContract())
	problems.push("apps/ui/native/rune/src/contract.rs is out of date: run `bun run contract:rune`.")
if ((await Bun.file(fixtures).text()) !== wireFixtures())
	problems.push("apps/ui/native/rune/src/wire_fixtures.txt is out of date: run `bun run contract:rune`.")

const literal = /\b(?:class|tokens\("class"\))\s*\(\s*"([^"]+)"/g
for (const file of readdirSync(native).filter((name) => name.endsWith(".rs") && name !== "contract.rs")) {
	const text = await Bun.file(new URL(file, native)).text()
	for (const match of text.matchAll(literal))
		problems.push(
			`${file} checks the class "${match[1]}" by a literal: add it to NativeClass and use cls::…`,
		)
}

const sources = new URL("../src/", import.meta.url)
const components = (
	await Promise.all(
		readdirSync(sources, { recursive: true, encoding: "utf8" })
			.filter(
				(file) =>
					file.endsWith(".ts") && !file.includes(".test.") && !file.includes("native-contract"),
			)
			.map((file) => Bun.file(new URL(file, sources)).text()),
	)
).join("\n")
const keys = Object.entries(NativeClass)
for (const [key, name] of keys) {
	const forms = [`NativeClass.${key}`, `"${name}"`, `"${name} `, ` ${name}"`, ` ${name} `, `\`${name}\``]
	if (!forms.some((form) => components.includes(form)))
		problems.push(`No component writes the class "${name}" (NativeClass.${key}) any more.`)
}

if (problems.length > 0) {
	for (const problem of problems) console.error(problem)
	process.exit(1)
}
