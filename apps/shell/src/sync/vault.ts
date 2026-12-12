/** Node I/O boundary. Only ciphertext goes into the selected folder, including temporary files. */
import { createCipheriv, createDecipheriv, randomBytes, randomUUID, scrypt } from "node:crypto"
import { constants } from "node:fs"
import { lstat, mkdir, open, readdir, realpath, rename, rm } from "node:fs/promises"
import { isAbsolute, join } from "node:path"
import { Context, Redacted, Schema } from "effect"
import { type ProfileId, SyncPassphrase } from "@bark/protocol"
import { profileDir } from "../profiles.ts"
import { isInside } from "../storage.ts"
import { DeviceId } from "./items.ts"
import { Entries, Checkpoint } from "./journal.ts"

export interface SyncPlatform {
	readonly choose: (create: boolean) => Promise<string | undefined>
	readonly protect: (text: string) => Promise<Buffer>
	readonly unlock: (wrapped: Buffer) => Promise<string>
}
export const SyncHost = Context.Reference<SyncPlatform | null>("bark/SyncHost", { defaultValue: () => null })

const VAULT = "Bark Sync"
const HEADER = "vault-v1"
const LOCAL = "sync-v1"
const MAX_BYTES = 16 * 1024 * 1024
const Settings = Schema.Struct({
	device: DeviceId,
	directory: Schema.String,
	key: Schema.String,
	salt: Schema.String,
})
type Settings = typeof Settings.Type
const decodeSettings = Schema.decodeUnknownSync(Schema.fromJsonString(Settings))
const decodeLocal = Schema.decodeUnknownSync(
	Schema.fromJsonString(
		Schema.Struct({
			wrapped: Schema.String,
			checkpoint: Schema.String,
		}),
	),
)
const checkpointCodec = Schema.fromJsonString(Schema.toCodecJson(Checkpoint))
const replicaCodec = Schema.fromJsonString(
	Schema.toCodecJson(Schema.Struct({ version: Schema.Literal(1), entries: Entries })),
)
const decodeCheckpoint = Schema.decodeUnknownSync(checkpointCodec)
const decodeReplica = Schema.decodeUnknownSync(replicaCodec)
const encodeCheckpoint = Schema.encodeSync(checkpointCodec)
const encodeReplica = Schema.encodeSync(replicaCodec)
const validDevice = Schema.is(DeviceId)

const read = async (path: string, limit = MAX_BYTES) => {
	const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
	try {
		const info = await file.stat()
		if (!info.isFile() || info.size > limit) throw new Error("Invalid file")
		return await file.readFile()
	} finally {
		await file.close()
	}
}

const write = async (path: string, data: Buffer | string) => {
	if (Buffer.byteLength(data) > MAX_BYTES) throw new Error("Sync file too large")
	const temp = path + "." + randomUUID() + ".tmp"
	const file = await open(temp, "wx", 0o600)
	try {
		try {
			await file.writeFile(data)
			await file.sync()
		} finally {
			await file.close()
		}
		await rename(temp, path)
	} finally {
		await rm(temp, { force: true })
	}
}

const deriveKey = (passphrase: string, salt: Buffer) =>
	new Promise<Buffer>((resolve, reject) => {
		scrypt(passphrase, salt, 32, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (error, key) => {
			if (error) reject(error)
			else resolve(key)
		})
	})

/** The version, vault salt and file identity are authenticated along with the contents. */
const aad = (settings: Settings, name: string) => Buffer.from("Bark Sync v1/" + settings.salt + "/" + name)
const seal = (settings: Settings, name: string, text: string) => {
	const nonce = randomBytes(12)
	const cipher = createCipheriv("aes-256-gcm", Buffer.from(settings.key, "base64"), nonce)
	cipher.setAAD(aad(settings, name))
	return Buffer.concat([nonce, cipher.update(text, "utf8"), cipher.final(), cipher.getAuthTag()])
}
const unseal = (settings: Settings, name: string, data: Buffer) => {
	if (data.length < 28) throw new Error("Truncated sync file")
	const decipher = createDecipheriv(
		"aes-256-gcm",
		Buffer.from(settings.key, "base64"),
		data.subarray(0, 12),
	)
	decipher.setAAD(aad(settings, name))
	decipher.setAuthTag(data.subarray(-16))
	return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString("utf8")
}

const checkPath = async (root: string, directory: string) => {
	const local = await realpath(root)
	if (!isAbsolute(directory) || isInside(directory, local) || isInside(local, directory))
		throw new Error("Use a separate folder")
}

const exists = async (path: string) => {
	try {
		await lstat(path)
		return true
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return false
		throw error
	}
}
export const configured = (root: string) => exists(join(root, LOCAL))
/** Never attach an incoming profile to an orphaned directory and load its extensions or site data. */
export const ensureNewProfile = async (root: string, id: ProfileId) => {
	if (await exists(profileDir(root, id))) throw new Error("Profile already on disk")
}
export const disconnect = (root: string) => rm(join(root, LOCAL), { force: true })

/** One independently replaced replica per device. Authenticate every replica before exposing any of them. */
const exchange = async (root: string, settings: Settings, wrapped: string, previous: Checkpoint | null) => {
	const { directory, device, salt } = settings
	await checkPath(root, directory)
	if ((await realpath(directory)) !== directory) throw new Error("Folder moved")
	const header = await read(join(directory, HEADER), 128)
	if (
		header.subarray(0, 16).toString("base64") !== salt ||
		unseal(settings, HEADER, header.subarray(16)) !== HEADER
	)
		throw new Error("Different sync folder")
	const files = (await readdir(directory)).filter((name) => name.endsWith(".bark"))
	const own = device + ".bark"
	if (files.filter((name) => name !== own).length >= 128) throw new Error("Too many devices")
	const replicas: Array<Entries> = []
	let published: string | undefined
	let total = 0
	for (const name of files) {
		if (!validDevice(name.slice(0, -5))) throw new Error("Unknown replica")
		const bytes = await read(join(directory, name))
		if (name !== own) total += bytes.length
		if (total > MAX_BYTES * 4) throw new Error("Sync folder too large")
		const text = unseal(settings, name, bytes)
		replicas.push(decodeReplica(text).entries)
		if (name === own) published = text
	}
	const remote = replicas.flat()
	const commit = async (next: Checkpoint) => {
		const payload = encodeReplica({ version: 1, entries: next.entries })
		const checkpoint = encodeCheckpoint(next)
		const size = Buffer.byteLength(payload) + 28
		if (size > MAX_BYTES || total + size > MAX_BYTES * 4) throw new Error("Replica too large")
		// Commit the observed state first. A failed upload is retried from this durable copy.
		if (!previous || checkpoint !== encodeCheckpoint(previous))
			await write(
				join(root, LOCAL),
				JSON.stringify({
					wrapped,
					checkpoint: seal(settings, LOCAL + "/" + device, checkpoint).toString("base64"),
				}),
			)
		if (published !== payload) await write(join(directory, own), seal(settings, own, payload))
	}
	const identity = {
		publicKey: device,
		privateKey: Redacted.make(Uint8Array.from(Buffer.from(settings.key, "base64"))),
	}
	return { device, identity, previous, remote, commit }
}

export type Session = Awaited<ReturnType<typeof exchange>>

export const connect = async (
	root: string,
	host: SyncPlatform,
	parent: string,
	passphrase: string,
	create: boolean,
) => {
	if ((await configured(root)) || !Schema.is(SyncPassphrase)(passphrase) || passphrase.trim().length < 12)
		throw new Error("Invalid setup")
	const directory = join(await realpath(parent), VAULT)
	await checkPath(root, directory)
	if (!create && (await realpath(directory)) !== directory) throw new Error("Folder moved")
	const salt = create ? randomBytes(16) : (await read(join(directory, HEADER), 128)).subarray(0, 16)
	const key = await deriveKey(passphrase, salt)
	const settings = {
		directory,
		device: randomUUID(),
		salt: salt.toString("base64"),
		key: key.toString("base64"),
	}
	const wrapped = (await host.protect(JSON.stringify(settings))).toString("base64")
	if (create) {
		await mkdir(directory, { mode: 0o700 })
		await write(join(directory, HEADER), Buffer.concat([salt, seal(settings, HEADER, HEADER)]))
	}
	return exchange(root, settings, wrapped, null)
}

export const resume = async (root: string, host: SyncPlatform) => {
	const local = decodeLocal((await read(join(root, LOCAL))).toString("utf8"))
	const settings = decodeSettings(await host.unlock(Buffer.from(local.wrapped, "base64")))
	const previous = decodeCheckpoint(
		unseal(settings, LOCAL + "/" + settings.device, Buffer.from(local.checkpoint, "base64")),
	)
	return exchange(root, settings, local.wrapped, previous)
}
