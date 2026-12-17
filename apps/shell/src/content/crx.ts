/**
 * A Chrome Web Store package (`.crx`) taken apart without Chrome: its id, the public key that id is made
 * from, and the files of the zip inside it. Chrome loads what the shell installs as an unpacked extension
 * (`extensions.rs`), whose id comes from the `key` its manifest carries, so the key is written into the
 * manifest and the extension keeps the id the store gave it, which its native messaging hosts and the
 * sites that talk to it know it by.
 */
import { createHash, createPublicKey, type KeyObject, verify } from "node:crypto"
import { inflateRawSync } from "node:zlib"

export class CrxInvalid extends Error {
	override readonly name = "CrxInvalid"
}

/** 16 bytes as Chrome writes an id: each nibble a letter from a to p. */
const lettersOf = (bytes: Uint8Array) =>
	[...bytes]
		.flatMap((byte) => [byte >> 4, byte & 15])
		.map((nibble) => String.fromCharCode(97 + nibble))
		.join("")

/** Chrome's id for a key or a path: the first 16 bytes of its SHA-256. */
export const extensionIdOf = (bytes: Uint8Array | string) =>
	lettersOf(createHash("sha256").update(bytes).digest().subarray(0, 16))

/** A field of a protocol buffer message: its number, and its bytes when it is length-delimited. */
interface Field {
	readonly number: number
	readonly bytes: Uint8Array | undefined
}

const varint = (bytes: Uint8Array, at: number): [number, number] => {
	let value = 0
	let shift = 0
	let index = at
	for (;;) {
		const byte = bytes[index++]
		if (byte === undefined) throw new CrxInvalid("A field runs past the header")
		value += (byte & 0x7f) * 2 ** shift
		shift += 7
		if ((byte & 0x80) === 0) return [value, index]
	}
}

/** The fields of a protocol buffer message, as much of the format as a CRX header uses. */
const fields = (bytes: Uint8Array): ReadonlyArray<Field> => {
	const found: Array<Field> = []
	let at = 0
	while (at < bytes.length) {
		const [key, next] = varint(bytes, at)
		const number = Math.floor(key / 8)
		const wire = key % 8
		at = next
		if (wire === 0) at = varint(bytes, at)[1]
		else if (wire === 1) at += 8
		else if (wire === 5) at += 4
		else if (wire === 2) {
			const [length, start] = varint(bytes, at)
			if (start + length > bytes.length) throw new CrxInvalid("A field runs past the header")
			found.push({ number, bytes: bytes.subarray(start, start + length) })
			at = start + length
			continue
		} else throw new CrxInvalid(`A header field of wire type ${wire}`)
		found.push({ number, bytes: undefined })
	}
	return found
}

const uint32 = (bytes: Uint8Array, at: number) =>
	new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(at, true)

export interface Crx {
	readonly id: string
	/** The public key the id is made from, which the unpacked manifest's `key` carries in base64. */
	readonly publicKey: Uint8Array
	readonly zip: Uint8Array
}

/**
 * The SHA-256 of the Chrome Web Store's own key (its DER SubjectPublicKeyInfo, ECDSA), which signs every
 * package the store serves: Chrome's `kPublisherKeyHash` (`components/crx_file/crx_verifier.cc`).
 */
const STORE_KEY_HASH = "61f7f2a6bfcf74cd0bc1fe2497cc9b04254c658f79f2145392867ea8366367cf"

/** What every proof signs before the archive: Chrome's `kSignatureContext`. */
const SIGNATURE_CONTEXT = new TextEncoder().encode("CRX3 SignedData\0")

/** A key and its signature, from a header's `sha256_with_rsa` (2) or `sha256_with_ecdsa` (3) proofs. */
interface Proof {
	readonly kind: "rsa" | "ec"
	readonly key: Uint8Array
	readonly signature: Uint8Array
}

const proofsOf = (header: ReadonlyArray<Field>): ReadonlyArray<Proof> =>
	header.flatMap((field) => {
		const kind = field.number === 2 ? "rsa" : field.number === 3 ? "ec" : undefined
		if (kind === undefined || field.bytes === undefined) return []
		const parts = fields(field.bytes)
		const key = parts.find((part) => part.number === 1)?.bytes
		const signature = parts.find((part) => part.number === 2)?.bytes
		if (key === undefined || signature === undefined)
			throw new CrxInvalid("A proof lacks its key or signature")
		return [{ kind, key, signature }]
	})

/**
 * The package's id, key and zip, once its signatures hold, as Chrome checks a package from the store
 * (`crx_file::Verify` with `kCrx3WithPublisherProof`): every proof in the header signs the signed header
 * and the archive, one RSA key makes the id the header names (the developer's, which the unpacked
 * manifest carries as `key`), and one proof is the store's own. CRX2, which Chrome no longer installs, is
 * refused. `storeKeyHash` is the store's key's, as tests give their own (Chrome's `kPublisherTestKeyHash`).
 */
export const readCrx = (bytes: Uint8Array, storeKeyHash = STORE_KEY_HASH): Crx => {
	if (bytes.length < 12 || new TextDecoder().decode(bytes.subarray(0, 4)) !== "Cr24")
		throw new CrxInvalid("Not a Chrome extension package")
	const version = uint32(bytes, 4)
	if (version !== 3) throw new CrxInvalid(`A package of version ${version}, not 3`)
	const headerLength = uint32(bytes, 8)
	if (12 + headerLength > bytes.length) throw new CrxInvalid("The header runs past the package")
	const header = fields(bytes.subarray(12, 12 + headerLength))
	const signed = header.find((field) => field.number === 10000)?.bytes
	const crxId = signed && fields(signed).find((field) => field.number === 1)?.bytes
	if (signed === undefined || crxId === undefined) throw new CrxInvalid("The package names no id")
	const id = lettersOf(crxId)
	const zip = bytes.subarray(12 + headerLength)
	const proofs = proofsOf(header)
	const size = new Uint8Array(4)
	new DataView(size.buffer).setUint32(0, signed.length, true)
	const message = Buffer.concat([SIGNATURE_CONTEXT, size, signed, zip])
	for (const proof of proofs) {
		let key: KeyObject
		try {
			key = createPublicKey({ key: Buffer.from(proof.key), format: "der", type: "spki" })
		} catch {
			throw new CrxInvalid("A proof's key is not a public key")
		}
		if (key.asymmetricKeyType !== proof.kind)
			throw new CrxInvalid(`A ${proof.kind} proof with another kind of key`)
		if (!verify("sha256", message, key, proof.signature))
			throw new CrxInvalid("A signature of the package fails")
	}
	const publicKey = proofs.find((proof) => proof.kind === "rsa" && extensionIdOf(proof.key) === id)?.key
	if (publicKey === undefined) throw new CrxInvalid("No key of the package makes its id")
	if (!proofs.some((proof) => createHash("sha256").update(proof.key).digest("hex") === storeKeyHash))
		throw new CrxInvalid("The Chrome Web Store did not sign the package")
	return { id, publicKey, zip }
}

export interface ZipEntry {
	/** Its path in the archive, with `/` between folders. */
	readonly name: string
	readonly data: Uint8Array
}

/**
 * The files of a zip, from its central directory: stored or deflated, as Chrome's packages are. A path
 * that would leave the folder it is unpacked into (`..`, or from the root) makes the whole zip invalid.
 */
export const readZip = (zip: Uint8Array): ReadonlyArray<ZipEntry> => {
	const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
	let end = -1
	for (let at = zip.length - 22; at >= Math.max(0, zip.length - 22 - 0xffff); at--)
		if (view.getUint32(at, true) === 0x06054b50) {
			end = at
			break
		}
	if (end < 0) throw new CrxInvalid("The package holds no zip")
	const count = view.getUint16(end + 10, true)
	let at = view.getUint32(end + 16, true)
	const decoder = new TextDecoder()
	const entries: Array<ZipEntry> = []
	for (let index = 0; index < count; index++) {
		if (at + 46 > zip.length || view.getUint32(at, true) !== 0x02014b50)
			throw new CrxInvalid("The zip's directory is broken")
		const method = view.getUint16(at + 10, true)
		const compressed = view.getUint32(at + 20, true)
		const nameLength = view.getUint16(at + 28, true)
		const extraLength = view.getUint16(at + 30, true)
		const commentLength = view.getUint16(at + 32, true)
		const local = view.getUint32(at + 42, true)
		const name = decoder.decode(zip.subarray(at + 46, at + 46 + nameLength))
		at += 46 + nameLength + extraLength + commentLength
		if (name.endsWith("/")) continue
		if (name.startsWith("/") || name.split(/[/\\]/).includes(".."))
			throw new CrxInvalid(`A file outside the extension: ${name}`)
		if (local + 30 > zip.length || view.getUint32(local, true) !== 0x04034b50)
			throw new CrxInvalid(`The zip's entry for ${name} is broken`)
		const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
		const raw = zip.subarray(start, start + compressed)
		if (method === 0) entries.push({ name, data: raw })
		else if (method === 8) entries.push({ name, data: new Uint8Array(inflateRawSync(raw)) })
		else throw new CrxInvalid(`${name} is compressed in a way Chrome's packages are not (${method})`)
	}
	return entries
}
