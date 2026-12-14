import { createHash } from "node:crypto"
import { deflateRawSync } from "node:zlib"
import { describe, expect, it } from "vitest"
import { CrxInvalid, extensionIdOf, readCrx, readZip } from "./crx.ts"

const text = (value: string) => new TextEncoder().encode(value)
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)

const uint32 = (value: number) => {
	const bytes = new Uint8Array(4)
	new DataView(bytes.buffer).setUint32(0, value, true)
	return bytes
}
const uint16 = (value: number) => {
	const bytes = new Uint8Array(2)
	new DataView(bytes.buffer).setUint16(0, value, true)
	return bytes
}
const join = (...parts: ReadonlyArray<Uint8Array>) => {
	const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
	let at = 0
	for (const part of parts) {
		out.set(part, at)
		at += part.length
	}
	return out
}

/** A zip of `files`, each stored or deflated, with its central directory, as a packer writes one. */
const zipOf = (files: ReadonlyArray<{ name: string; data: Uint8Array; deflate?: boolean }>) => {
	const locals: Array<Uint8Array> = []
	const directory: Array<Uint8Array> = []
	let offset = 0
	for (const file of files) {
		const name = text(file.name)
		const body = file.deflate === true ? new Uint8Array(deflateRawSync(file.data)) : file.data
		const method = file.deflate === true ? 8 : 0
		const local = join(
			uint32(0x04034b50),
			uint16(20),
			uint16(0),
			uint16(method),
			new Uint8Array(8),
			uint32(body.length),
			uint32(file.data.length),
			uint16(name.length),
			uint16(0),
			name,
			body,
		)
		directory.push(
			join(
				uint32(0x02014b50),
				uint16(20),
				uint16(20),
				uint16(0),
				uint16(method),
				new Uint8Array(8),
				uint32(body.length),
				uint32(file.data.length),
				uint16(name.length),
				uint16(0),
				uint16(0),
				new Uint8Array(8),
				uint32(offset),
				name,
			),
		)
		locals.push(local)
		offset += local.length
	}
	const central = join(...directory)
	const end = join(
		uint32(0x06054b50),
		new Uint8Array(4),
		uint16(files.length),
		uint16(files.length),
		uint32(central.length),
		uint32(offset),
		uint16(0),
	)
	return join(...locals, central, end)
}

const varint = (value: number) => {
	const out: Array<number> = []
	let rest = value
	while (rest >= 0x80) {
		out.push((rest & 0x7f) | 0x80)
		rest = Math.floor(rest / 128)
	}
	out.push(rest)
	return new Uint8Array(out)
}
/** A length-delimited protocol buffer field. */
const field = (number: number, bytes: Uint8Array) => join(varint(number * 8 + 2), varint(bytes.length), bytes)

/** A CRX3 package: proofs for each key, and the id it names made from `idKey`. */
const crx3 = (keys: ReadonlyArray<Uint8Array>, idKey: Uint8Array, zip: Uint8Array) => {
	const crxId = createHash("sha256").update(idKey).digest().subarray(0, 16)
	const header = join(
		...keys.map((key) => field(2, join(field(1, key), field(2, text("signature"))))),
		field(10000, field(1, crxId)),
	)
	return join(text("Cr24"), uint32(3), uint32(header.length), header, zip)
}

describe("readCrx", () => {
	const zip = zipOf([
		{ name: "manifest.json", data: text('{"name":"Probe","version":"1"}') },
		{ name: "js/popup.js", data: text("console.log('popup')".repeat(20)), deflate: true },
	])

	it("finds the key the package's id is made from among its proofs, and its zip", () => {
		const own = text("the extension's key")
		const store = text("the store's key")
		const crx = readCrx(crx3([store, own], own, zip))
		expect(crx.id).toBe(extensionIdOf(own))
		expect(crx.id).toMatch(/^[a-p]{32}$/)
		expect(decode(crx.publicKey)).toBe("the extension's key")
		expect(readZip(crx.zip).map((entry) => [entry.name, decode(entry.data)])).toEqual([
			["manifest.json", '{"name":"Probe","version":"1"}'],
			["js/popup.js", "console.log('popup')".repeat(20)],
		])
	})

	it("reads a CRX2 package's one key", () => {
		const key = text("an old key")
		const signature = text("sig")
		const crx = readCrx(
			join(text("Cr24"), uint32(2), uint32(key.length), uint32(signature.length), key, signature, zip),
		)
		expect(crx.id).toBe(extensionIdOf(key))
		expect(readZip(crx.zip)).toHaveLength(2)
	})

	it("refuses a package no key of which makes its id, and what is no package", () => {
		expect(() => readCrx(crx3([text("a key")], text("another key"), zip))).toThrow(CrxInvalid)
		expect(() => readCrx(zip)).toThrow("Not a Chrome extension package")
	})
})

describe("readZip", () => {
	it("refuses a file that would land outside the extension's folder", () => {
		expect(() => readZip(zipOf([{ name: "../escape.js", data: text("x") }]))).toThrow(CrxInvalid)
		expect(() => readZip(zipOf([{ name: "/etc/escape", data: text("x") }]))).toThrow(CrxInvalid)
	})

	it("leaves folders out", () => {
		const entries = readZip(
			zipOf([
				{ name: "img/", data: new Uint8Array() },
				{ name: "img/a.png", data: text("png") },
			]),
		)
		expect(entries.map((entry) => entry.name)).toEqual(["img/a.png"])
	})
})
