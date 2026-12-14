/**
 * The Electron Bark's sign-ins as a smoke run finds them (`electron-sign-ins.ts`): the launcher lays a cookie
 * of the check site's host out in its throwaway profile as the Electron Bark kept it, encrypted with a
 * password of the run's own (never the keychain's), and the check page must then see it.
 */
import { createCipheriv, createHash, pbkdf2Sync } from "node:crypto"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

/** The Safe Storage password the run's cookie is encrypted with, which the run's keychain answers. */
export const SMOKE_SAFE_STORAGE = "bark-smoke-safe-storage"

/** The cookie the check page must see: sent to the check site (`127.0.0.1`, any port). */
export const SMOKE_SIGN_IN = { name: "bark-electron", value: "signed-in" } as const

/** Seconds between Chromium's epoch (1601) and Unix's. */
const CHROMIUM_EPOCH_OFFSET = 11_644_473_600

/** A value as Chrome on macOS encrypts it in a version 24 database: `v10`, the host's hash, the value. */
const encrypt = (value: string, host: string) => {
	const key = pbkdf2Sync(SMOKE_SAFE_STORAGE, "saltysalt", 1003, 16, "sha1")
	const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "))
	const plain = Buffer.concat([createHash("sha256").update(host).digest(), Buffer.from(value)])
	return Buffer.concat([Buffer.from("v10"), cipher.update(plain), cipher.final()])
}

/** The default profile's cookies in `profile`, where the Electron Bark kept them (`Partitions/bark/Cookies`). */
export const writeElectronFixture = (profile: string) => {
	const folder = join(profile, "Partitions", "bark")
	mkdirSync(folder, { recursive: true })
	const database = new DatabaseSync(join(folder, "Cookies"))
	database.exec(`
		CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
		INSERT INTO meta VALUES ('version', '24');
		CREATE TABLE cookies (host_key TEXT, top_frame_site_key TEXT, name TEXT, value TEXT,
			encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER,
			has_expires INTEGER, samesite INTEGER)`)
	const host = "127.0.0.1"
	const expires = (Math.floor(Date.now() / 1000) + 24 * 3600 + CHROMIUM_EPOCH_OFFSET) * 1_000_000
	database
		.prepare("INSERT INTO cookies VALUES (?, '', ?, '', ?, '/', ?, 0, 0, 1, 1)")
		.run(host, SMOKE_SIGN_IN.name, encrypt(SMOKE_SIGN_IN.value, host), expires)
	database.close()
}
