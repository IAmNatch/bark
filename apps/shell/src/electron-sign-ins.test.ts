import { describe, expect, it } from "vitest"
import type { CookieDetails } from "@bark/engine"
import { DEFAULT_PROFILE_ID, ProfileId } from "@bark/protocol"
import { Effect, FileSystem, Schema } from "effect"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { createCipheriv, createHash, pbkdf2Sync } from "node:crypto"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import {
	electronCookieFiles,
	type KeychainAnswer,
	MIGRATION_FILE,
	migrateSignIns,
} from "./electron-sign-ins.ts"

const PASSWORD = "electron-fixture-password"
const WORK = ProfileId.make("3f0c9a52-6d1e-4b7a-9c2f-1a2b3c4d5e6f")
/** A year from now and a year ago, in Unix seconds. */
const LATER = Math.floor(Date.now() / 1000) + 365 * 24 * 3600
const EARLIER = Math.floor(Date.now() / 1000) - 365 * 24 * 3600

/** A value as Chrome on macOS encrypts it in a version 24 database: `v10`, then the domain's hash and the value. */
const encrypt = (value: string, host: string, password = PASSWORD) => {
	const key = pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1")
	const cipher = createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " "))
	const plain = Buffer.concat([createHash("sha256").update(host).digest(), Buffer.from(value)])
	return Buffer.concat([Buffer.from("v10"), cipher.update(plain), cipher.final()])
}

interface FixtureCookie {
	readonly host: string
	readonly name: string
	readonly value: string
	readonly path?: string
	readonly expires?: number
	readonly secure?: boolean
	/** Set under another top-level site (CHIPS): Bark cannot set those. */
	readonly partitioned?: boolean
}

/** A `Cookies` database at `file`, as Chromium 96 and later write it, with `cookies` encrypted. */
const writeCookies = (file: string, cookies: ReadonlyArray<FixtureCookie>, password = PASSWORD) => {
	mkdirSync(dirname(file), { recursive: true })
	const database = new DatabaseSync(file)
	database.exec(`
		CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
		INSERT INTO meta VALUES ('version', '24');
		CREATE TABLE cookies (creation_utc INTEGER, host_key TEXT, top_frame_site_key TEXT, name TEXT,
			value TEXT, encrypted_value BLOB, path TEXT, expires_utc INTEGER, is_secure INTEGER,
			is_httponly INTEGER, has_expires INTEGER, samesite INTEGER)`)
	const insert = database.prepare("INSERT INTO cookies VALUES (0, ?, ?, ?, '', ?, ?, ?, ?, 1, 1, 1)")
	for (const cookie of cookies)
		insert.run(
			cookie.host,
			cookie.partitioned === true ? "https://other.example" : "",
			cookie.name,
			encrypt(cookie.value, cookie.host, password),
			cookie.path ?? "/",
			((cookie.expires ?? LATER) + 11_644_473_600) * 1_000_000,
			cookie.secure === false ? 0 : 1,
		)
	database.close()
}

/** BOUNDARY: what the migration recorded, as written to disk. */
const decodeRecord = Schema.decodeUnknownSync(
	Schema.fromJsonString(Schema.Struct({ outcome: Schema.String })),
)

/** What each profile was asked to set, by its id. */
type Sets = Map<ProfileId, Array<CookieDetails>>

/**
 * Migrates the Electron folder `make` lays out, into the default profile and Work, with `keychain`, twice
 * over when `again`: what was set, what each run gave back, and what was recorded.
 */
const migrate = (
	make: (root: string) => void,
	keychain: Effect.Effect<KeychainAnswer>,
	options: { readonly again?: boolean; readonly runs?: number; readonly failing?: boolean } = {},
) =>
	Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const root = yield* fs.makeTempDirectoryScoped({ prefix: "bark-electron-test-" })
		make(root)
		const sets: Sets = new Map()
		let asked = 0
		const counted = keychain.pipe(Effect.tap(() => Effect.sync(() => (asked += 1))))
		const targets = [DEFAULT_PROFILE_ID, WORK].map((id) => ({
			id,
			setCookie: (details: CookieDetails) =>
				options.failing === true
					? Effect.fail("Chromium is unavailable")
					: Effect.sync(() => void sets.set(id, [...(sets.get(id) ?? []), details])),
		}))
		const files = electronCookieFiles(root, DEFAULT_PROFILE_ID)
			.concat(electronCookieFiles(root, WORK))
			.filter((file) => existsSync(file))
		const before = files.map((file) => readFileSync(file))
		const first = yield* migrateSignIns(root, targets, counted)
		const second = options.again === true ? yield* migrateSignIns(root, targets, counted) : undefined
		for (let run = 1; run < (options.runs ?? 1); run += 1) yield* migrateSignIns(root, targets, counted)
		const recorded = (yield* fs.exists(join(root, MIGRATION_FILE)))
			? decodeRecord(yield* fs.readFileString(join(root, MIGRATION_FILE))).outcome
			: null
		return {
			sets,
			first,
			second,
			asked,
			recorded,
			unchanged: files.every((file, index) =>
				readFileSync(file).equals(before[index] ?? Buffer.alloc(0)),
			),
		}
	}).pipe(Effect.scoped, Effect.provide(NodeServices.layer), Effect.runPromise)

const read: Effect.Effect<KeychainAnswer> = Effect.succeed({ _tag: "Read", password: PASSWORD })

/** The Electron Bark's folder as it left it: the default profile's partition and Work's. */
const electronFolder = (root: string) => {
	writeCookies(join(root, "Partitions", "bark", "Network", "Cookies"), [
		{ host: ".example.com", name: "sid", value: "default-session" },
		{ host: "old.example", name: "gone", value: "x", expires: EARLIER },
		{ host: "embedded.example", name: "chip", value: "x", partitioned: true },
	])
	writeCookies(join(root, "Partitions", `bark-${WORK}`, "Network", "Cookies"), [
		{ host: "mail.work.example", name: "auth", value: "work-token", path: "/inbox", secure: false },
	])
}

describe("electronCookieFiles", () => {
	it("reads the default profile from the app's own session, then its partition, `persist:bark`", () => {
		expect(electronCookieFiles("/Bark", DEFAULT_PROFILE_ID)).toEqual([
			join("/Bark", "Cookies"),
			join("/Bark", "Network", "Cookies"),
			join("/Bark", "Partitions", "bark", "Cookies"),
			join("/Bark", "Partitions", "bark", "Network", "Cookies"),
		])
	})

	it("reads another profile from `persist:bark-<id>`, named in lower case as Electron names the folder", () => {
		expect(electronCookieFiles("/Bark", ProfileId.make("Work-ID"))).toEqual([
			join("/Bark", "Partitions", "bark-work-id", "Cookies"),
			join("/Bark", "Partitions", "bark-work-id", "Network", "Cookies"),
		])
	})
})

describe("migrateSignIns", () => {
	it("sets each Electron partition's cookies, decrypted, in the profile of the same id, once", async () => {
		const run = await migrate(electronFolder, read, { again: true })
		expect(run.sets.get(DEFAULT_PROFILE_ID)).toEqual([
			{
				url: "https://example.com/",
				name: "sid",
				value: "default-session",
				path: "/",
				secure: true,
				httpOnly: true,
				sameSite: "lax",
				domain: ".example.com",
				expirationDate: LATER,
			},
		])
		expect(run.sets.get(WORK)).toEqual([
			{
				url: "http://mail.work.example/inbox",
				name: "auth",
				value: "work-token",
				path: "/inbox",
				secure: false,
				httpOnly: true,
				sameSite: "lax",
				expirationDate: LATER,
			},
		])
		expect(run.first).toEqual([DEFAULT_PROFILE_ID, WORK])
		expect(run.recorded).toBe("Migrated")
		expect(run.second).toEqual([])
		expect(run.asked).toBe(1)
		expect(run.unchanged).toBe(true)
	})

	it("takes a partition's cookie over the app session's of the same name, domain and path", async () => {
		const run = await migrate((root) => {
			writeCookies(join(root, "Network", "Cookies"), [
				{ host: ".example.com", name: "sid", value: "stale" },
				{ host: "login.example", name: "only-here", value: "kept" },
			])
			electronFolder(root)
		}, read)
		expect(run.sets.get(DEFAULT_PROFILE_ID)?.map(({ name, value }) => `${name}=${value}`)).toEqual([
			"sid=default-session",
			"only-here=kept",
		])
	})

	it("asks the keychain nothing when the Electron Bark left no cookies", async () => {
		const run = await migrate(() => {}, Effect.die("The keychain was asked"))
		expect(run).toMatchObject({ first: [], asked: 0, recorded: "Nothing" })
	})

	it.each([
		["there is no Safe Storage item", { _tag: "Missing" } as const, "NoKeychainItem"],
		[
			"the item's password opens none of the cookies",
			{ _tag: "Read", password: "another" } as const,
			"Undecryptable",
		],
	])("sets nothing and asks no more when %s", async (_, answer: KeychainAnswer, outcome) => {
		const run = await migrate(electronFolder, Effect.succeed(answer), { again: true })
		expect(run).toMatchObject({ first: [], second: [], asked: 1, recorded: outcome, unchanged: true })
		expect(run.sets.size).toBe(0)
	})

	it("asks the keychain again next launch when it refuses, until it has refused three times", async () => {
		const refused = Effect.succeed<KeychainAnswer>({ _tag: "Refused" })
		const twice = await migrate(electronFolder, refused, { runs: 2 })
		expect(twice).toMatchObject({ first: [], asked: 2, recorded: null, unchanged: true })
		const thrice = await migrate(electronFolder, refused, { runs: 4 })
		expect(thrice).toMatchObject({ first: [], asked: 3, recorded: "KeychainRefused", unchanged: true })
		expect(thrice.sets.size).toBe(0)
	})

	it("tries again next launch when Chromium takes none of the cookies", async () => {
		const run = await migrate(electronFolder, read, { again: true, failing: true })
		expect(run).toMatchObject({ first: [], second: [], asked: 2, recorded: null })
	})
})
