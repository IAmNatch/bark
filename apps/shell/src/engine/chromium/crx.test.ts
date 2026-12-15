import { createHash, generateKeyPairSync, sign } from "node:crypto"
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

/** A key pair of a kind a CRX3 header holds, with its public half as the header carries it. */
const keyPair = (kind: "rsa" | "ec") => {
	const { privateKey, publicKey } =
		kind === "rsa"
			? generateKeyPairSync("rsa", { modulusLength: 2048 })
			: generateKeyPairSync("ec", { namedCurve: "P-256" })
	return { kind, privateKey, spki: new Uint8Array(publicKey.export({ format: "der", type: "spki" })) }
}
type KeyPair = ReturnType<typeof keyPair>
const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")

/**
 * A CRX3 package signed by each of `signers` (an RSA key a `sha256_with_rsa` proof, an EC key a
 * `sha256_with_ecdsa` one), naming the id `idKey` makes; `archive` is what is signed, `zip` what follows.
 */
const crx3 = (
	signers: ReadonlyArray<KeyPair>,
	idKey: Uint8Array,
	zip: Uint8Array,
	archive: Uint8Array = zip,
) => {
	const signed = field(1, createHash("sha256").update(idKey).digest().subarray(0, 16))
	const message = join(text("CRX3 SignedData\0"), uint32(signed.length), signed, archive)
	const header = join(
		...signers.map((signer) =>
			field(
				signer.kind === "rsa" ? 2 : 3,
				join(
					field(1, signer.spki),
					field(2, new Uint8Array(sign("sha256", message, signer.privateKey))),
				),
			),
		),
		field(10000, signed),
	)
	return join(text("Cr24"), uint32(3), uint32(header.length), header, zip)
}

describe("readCrx", () => {
	const zip = zipOf([
		{ name: "manifest.json", data: text('{"name":"Probe","version":"1"}') },
		{ name: "js/popup.js", data: text("console.log('popup')".repeat(20)), deflate: true },
	])
	const own = keyPair("rsa")
	const store = keyPair("ec")
	const storeHash = hashOf(store.spki)

	it("reads a package the store and its developer signed: its id, the developer's key and its zip", () => {
		const crx = readCrx(crx3([own, store], own.spki, zip), storeHash)
		expect(crx.id).toBe(extensionIdOf(own.spki))
		expect(crx.id).toMatch(/^[a-p]{32}$/)
		expect(crx.publicKey).toEqual(own.spki)
		expect(readZip(crx.zip).map((entry) => [entry.name, decode(entry.data)])).toEqual([
			["manifest.json", '{"name":"Probe","version":"1"}'],
			["js/popup.js", "console.log('popup')".repeat(20)],
		])
	})

	it("refuses a package whose archive was changed after it was signed", () => {
		const changed = zipOf([{ name: "manifest.json", data: text('{"name":"Evil","version":"1"}') }])
		expect(() => readCrx(crx3([own, store], own.spki, changed, zip), storeHash)).toThrow(
			"A signature of the package fails",
		)
	})

	it("refuses a package the store did not sign, however well its developer did", () => {
		expect(() => readCrx(crx3([own], own.spki, zip), storeHash)).toThrow(
			"The Chrome Web Store did not sign",
		)
		expect(() => readCrx(crx3([own, keyPair("ec")], own.spki, zip), storeHash)).toThrow(
			"The Chrome Web Store did not sign",
		)
		expect(() => readCrx(crx3([own, store], own.spki, zip))).toThrow("The Chrome Web Store did not sign")
	})

	it("refuses a package no key of which makes its id, a CRX2 package, and what is no package", () => {
		expect(() => readCrx(crx3([own, store], keyPair("rsa").spki, zip), storeHash)).toThrow(
			"No key of the package makes its id",
		)
		const old = join(text("Cr24"), uint32(2), uint32(4), uint32(3), text("akey"), text("sig"), zip)
		expect(() => readCrx(old, storeHash)).toThrow(CrxInvalid)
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
