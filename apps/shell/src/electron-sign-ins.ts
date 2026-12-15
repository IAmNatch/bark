import type { CookieDetails } from "@bark/engine"
/**
 * The Electron Bark's sign-ins, brought into the Rune app once (`docs/updates.md`). The Electron Bark kept
 * each profile's cookies in a Chromium session of its own in the folder the Rune app keeps its profile in
 * (`~/Library/Application Support/Bark`): the default profile's in `Partitions/bark`, any other's in
 * `Partitions/bark-<id>`, and the app's default session in the folder itself. Each value is encrypted as
 * Chrome on macOS does it (`arc-profile.ts`), with a key derived from the "Bark Safe Storage" password in the
 * login keychain. Each cookie still good is set in the profile of the same id, in its Chromium session
 * (`Session.setCookie`).
 *
 * The Electron files are read from copies and never changed. What happened is written to
 * `electron-sign-ins.json` in the profile's folder, after which it never runs again: a site the person
 * signed out of since is not signed back in. A missing keychain item, a refusal to read it, or a key that
 * opens none of the cookies end it there too, so the keychain is asked once at most. Setting cookies that
 * Chromium takes none of (Chromium could not start) is tried again next launch.
 */
import { DEFAULT_PROFILE_ID, type ProfileId } from "@bark/protocol"
import { Context, Effect, FileSystem, Layer, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import * as NodeServices from "@effect/platform-node/NodeServices"
import { basename, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { cookieDetails, cookieKey, type CookieRow, cookieRowsIn, decryptCookie } from "./arc-profile.ts"

/**
 * The keychain item the Electron Bark kept its cookie key in. Electron names it after the app, which the
 * Electron Bark named "Bark" (`app.setName`): "<name> Safe Storage", with the account "<name> Key".
 */
const ELECTRON_KEYCHAIN = { service: "Bark Safe Storage", account: "Bark Key" } as const

/** What the migration did, in the profile's folder: once it is there, the migration is done. */
export const MIGRATION_FILE = "electron-sign-ins.json"
/** How many launches the keychain refused the item at, beside `MIGRATION_FILE` until it is written. */
const REFUSALS_FILE = "electron-sign-ins-refusals"
/**
 * How many launches ask the keychain before a refusal is taken as the answer: its prompt names `security`,
 * which one may deny by mistake, but a person who means it is not asked at every launch.
 */
const REFUSALS = 3

/** The partition the Electron Bark kept a profile's pages in (its `profilePartition`, `persist:` dropped). */
const electronPartition = (profile: ProfileId) =>
	profile === DEFAULT_PROFILE_ID ? "bark" : `bark-${profile}`

/**
 * The partition's folder in `Partitions`, as Electron names it (`MakePartitionName`): the name in lower
 * case, escaped.
 */
const partitionFolder = (partition: string) => encodeURIComponent(partition.toLowerCase())

/**
 * The cookie databases the Electron Bark may have kept the profile's cookies in, under `root`, its folder,
 * in the order they are read, a later one's cookie winning over an earlier one's of the same name, domain
 * and path: the app's own session (the folder itself) for the default profile alone, then the profile's
 * partition. Chromium moved each session's `Cookies` into `Network` in its version 96: the old place is
 * read before the new one.
 */
export const electronCookieFiles = (root: string, profile: ProfileId): ReadonlyArray<string> =>
	[
		...(profile === DEFAULT_PROFILE_ID ? [root] : []),
		join(root, "Partitions", partitionFolder(electronPartition(profile))),
	].flatMap((session) => [join(session, "Cookies"), join(session, "Network", "Cookies")])

/** One cookie database's rows and version (`cookieRowsIn`). */
interface CookieDatabase {
	readonly rows: ReadonlyArray<CookieRow>
	readonly version: number
}

/**
 * The cookies to set from `databases`, read in order, with the key from the Safe Storage `password`: those
 * still good at `now` (Unix seconds), each once, the last database's where two have it. `encrypted` and
 * `decrypted` count the encrypted values and those the key opened.
 */
const electronCookies = (
	databases: ReadonlyArray<CookieDatabase>,
	password: string,
	now: number,
): {
	readonly cookies: ReadonlyArray<CookieDetails>
	readonly encrypted: number
	readonly decrypted: number
} => {
	const key = cookieKey(password)
	const found = new Map<string, CookieDetails>()
	let encrypted = 0
	let decrypted = 0
	for (const { rows, version } of databases)
		for (const row of rows) {
			const sealed = row.encrypted_value.length > 0
			if (sealed) encrypted += 1
			const value = sealed ? decryptCookie(row.encrypted_value, key, version) : row.value
			if (value === null) continue
			if (sealed) decrypted += 1
			const details = cookieDetails(row, value, now)
			if (details !== null) found.set(`${row.host_key}\0${row.name}\0${row.path}`, details)
		}
	return { cookies: [...found.values()], encrypted, decrypted }
}

/** How the migration ended, as `MIGRATION_FILE` keeps it. */
const Outcome = Schema.Literals([
	/** Cookies were set. */
	"Migrated",
	/** The Electron Bark left no cookies here: a new install, or one that never signed in to anything. */
	"Nothing",
	/** There is no "Bark Safe Storage" item to decrypt them with. */
	"NoKeychainItem",
	/** The item is there, and reading it was refused (or failed), at `REFUSALS` launches. */
	"KeychainRefused",
	/** The item's key opens none of the cookies. */
	"Undecryptable",
])
type Outcome = typeof Outcome.Type

const encodeRecord = Schema.encodeSync(
	Schema.fromJsonString(Schema.Struct({ outcome: Outcome, cookies: Schema.Finite, at: Schema.String })),
)

/** A profile the cookies go to: its id, and how a cookie is set in its Chromium session. */
export interface SignInTarget {
	readonly id: ProfileId
	readonly setCookie: (details: CookieDetails) => Effect.Effect<void, unknown>
}

/** How many cookies are set at once: each is a request on the native line. */
const SETTING = 32

/**
 * Reads the cookie databases at `files` that are there, each from a copy (with its journal), which goes once
 * it is read. One that cannot be read is left out.
 */
const readCookieDatabases = Effect.fn("ElectronSignIns.readCookieDatabases")(function* (
	files: ReadonlyArray<string>,
) {
	const fs = yield* FileSystem.FileSystem
	const databases: Array<CookieDatabase> = []
	for (const file of files) {
		if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) continue
		const read = yield* Effect.gen(function* () {
			const temporary = yield* fs.makeTempDirectoryScoped({ prefix: "bark-electron-" })
			const copy = join(temporary, basename(file))
			yield* fs.copyFile(file, copy)
			for (const suffix of ["-wal", "-shm", "-journal"])
				yield* fs.copyFile(`${file}${suffix}`, `${copy}${suffix}`).pipe(Effect.ignore)
			const database = yield* Effect.acquireRelease(
				Effect.try(() => new DatabaseSync(copy, { readOnly: true })),
				(opened) => Effect.sync(() => opened.close()),
			)
			return yield* Effect.try(() => cookieRowsIn(database))
		}).pipe(
			Effect.scoped,
			Effect.tapError((error) =>
				Effect.logWarning("Could not read the Electron Bark's cookies", error),
			),
			Effect.option,
		)
		if (read._tag === "Some") databases.push(read.value)
	}
	return databases
})

/** Each profile's cookie databases from the Electron Bark in `root` that are there, read. */
const readElectronSignIns = Effect.fn("ElectronSignIns.read")(function* (
	root: string,
	profiles: ReadonlyArray<ProfileId>,
) {
	const read = new Map<ProfileId, ReadonlyArray<CookieDatabase>>()
	for (const profile of profiles) {
		const databases = yield* readCookieDatabases(electronCookieFiles(root, profile))
		if (databases.some(({ rows }) => rows.length > 0)) read.set(profile, databases)
	}
	return read
})

/** What the keychain gave for `ELECTRON_KEYCHAIN`: its password, or that it has no such item or would not say. */
export type KeychainAnswer =
	| { readonly _tag: "Read"; readonly password: string }
	| { readonly _tag: "Missing" }
	| { readonly _tag: "Refused" }

/**
 * Sets the Electron Bark's cookies in `root` in each of `profiles`, once, with the Safe Storage password
 * from `keychain`, which is asked only when there are cookies to decrypt, and gives the profiles that took
 * any: their pages loaded before may load again signed in. Nothing fails it; what cannot be done is logged.
 */
export const migrateSignIns = Effect.fn("ElectronSignIns.migrate")(function* (
	root: string,
	profiles: ReadonlyArray<SignInTarget>,
	keychain: Effect.Effect<KeychainAnswer>,
) {
	const fs = yield* FileSystem.FileSystem
	const record = (outcome: Outcome, cookies: number) =>
		fs
			.writeFileString(
				join(root, MIGRATION_FILE),
				encodeRecord({ outcome, cookies, at: new Date().toISOString() }),
			)
			.pipe(
				Effect.tap(() => Effect.logInfo("The Electron Bark's sign-ins", { outcome, cookies })),
				Effect.catch((error) => Effect.logWarning("Could not record the sign-ins' migration", error)),
				Effect.as<ReadonlyArray<ProfileId>>([]),
			)
	// Once it is recorded, or when whether it is cannot be told.
	if (yield* fs.exists(join(root, MIGRATION_FILE)).pipe(Effect.orElseSucceed(() => true))) return []
	const found = yield* readElectronSignIns(
		root,
		profiles.map(({ id }) => id),
	)
	if (found.size === 0) return yield* record("Nothing", 0)
	const key = yield* keychain
	if (key._tag === "Missing") return yield* record("NoKeychainItem", 0)
	if (key._tag === "Refused") {
		const before = yield* fs
			.readFileString(join(root, REFUSALS_FILE))
			.pipe(Effect.orElseSucceed(() => "0"))
		const refusals = (Number.isFinite(Number(before)) ? Number(before) : 0) + 1
		if (refusals >= REFUSALS) return yield* record("KeychainRefused", 0)
		yield* Effect.logInfo(
			"The keychain refused the Electron Bark's sign-ins; the next launch asks again",
			{
				refusals,
			},
		)
		return yield* fs.writeFileString(join(root, REFUSALS_FILE), String(refusals)).pipe(
			Effect.catch((error) => Effect.logWarning("Could not count the keychain's refusal", error)),
			Effect.as<ReadonlyArray<ProfileId>>([]),
		)
	}
	const now = Date.now() / 1000
	let encrypted = 0
	let decrypted = 0
	const plans = profiles.flatMap((target) => {
		const databases = found.get(target.id)
		if (databases === undefined) return []
		const plan = electronCookies(databases, key.password, now)
		encrypted += plan.encrypted
		decrypted += plan.decrypted
		return [{ target, cookies: plan.cookies }]
	})
	if (encrypted > 0 && decrypted === 0) return yield* record("Undecryptable", 0)
	const results = yield* Effect.forEach(plans, ({ target, cookies }) =>
		Effect.forEach(
			cookies,
			(details) =>
				target.setCookie(details).pipe(
					Effect.as(1),
					Effect.orElseSucceed(() => 0),
				),
			{ concurrency: SETTING },
		).pipe(
			Effect.map((each) => ({
				id: target.id,
				tried: cookies.length,
				set: each.reduce((sum: number, one) => sum + one, 0),
			})),
		),
	)
	const tried = results.reduce((sum, each) => sum + each.tried, 0)
	const set = results.reduce((sum, each) => sum + each.set, 0)
	// Chromium took none of them, as when it could not start: the next launch tries again.
	if (tried > 0 && set === 0) {
		yield* Effect.logWarning("Chromium took none of the Electron Bark's cookies", { tried })
		return []
	}
	yield* record("Migrated", set)
	return results.filter((each) => each.set > 0).map(({ id }) => id)
})

/** The service over `fs`, with the password `keychain` gives. */
const migrating = (fs: FileSystem.FileSystem, keychain: Effect.Effect<KeychainAnswer>) => ({
	migrate: (root: string, profiles: ReadonlyArray<SignInTarget>) =>
		migrateSignIns(root, profiles, keychain).pipe(Effect.provideService(FileSystem.FileSystem, fs)),
})

export class ElectronSignIns extends Context.Service<ElectronSignIns>()("bark/ElectronSignIns", {
	make: Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem
		const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

		/** `security` with `args`: what it printed, and whether it succeeded. */
		const security = (args: ReadonlyArray<string>) =>
			Effect.gen(function* () {
				const run = yield* spawner.spawn(ChildProcess.make("/usr/bin/security", [...args]))
				const [output, exitCode] = yield* Effect.all(
					[Stream.mkString(Stream.decodeText(run.stdout)), run.exitCode],
					{ concurrency: "unbounded" },
				)
				return { output, ok: Number(exitCode) === 0 }
			}).pipe(Effect.scoped)

		const item = ["-s", ELECTRON_KEYCHAIN.service, "-a", ELECTRON_KEYCHAIN.account]

		/**
		 * The login keychain's "Bark Safe Storage" password. Whether the item is there is read first, which
		 * asks nothing; reading its password is what macOS asks the person about, once.
		 */
		const keychain: Effect.Effect<KeychainAnswer> = Effect.gen(function* () {
			if (!(yield* security(["find-generic-password", ...item])).ok) return { _tag: "Missing" } as const
			const read = yield* security(["find-generic-password", "-w", ...item])
			return read.ok
				? ({ _tag: "Read", password: read.output.trim() } as const)
				: ({ _tag: "Refused" } as const)
		}).pipe(
			Effect.orElseSucceed((): KeychainAnswer => ({ _tag: "Missing" })),
			Effect.withSpan("ElectronSignIns.keychain"),
		)

		return migrating(fs, keychain)
	}),
}) {
	static readonly layer = Layer.effect(this, this.make).pipe(Layer.provide(NodeServices.layer))

	/** The migration with the Safe Storage password `keychain` gives, not the login keychain's: a smoke run's. */
	static readonly answering = (keychain: Effect.Effect<KeychainAnswer>) =>
		Layer.effect(
			this,
			Effect.gen(function* () {
				return migrating(yield* FileSystem.FileSystem, keychain)
			}),
		).pipe(Layer.provide(NodeServices.layer))
}
