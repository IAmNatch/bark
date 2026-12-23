/**
 * Arc for import tests: made-up `StorableSidebar.json` and `StorableArchiveItems.json` files in Arc's own
 * shape, read as Arc's are.
 */
import * as NodeServices from "@effect/platform-node/NodeServices"
import { ArcImport } from "@bark/protocol"
import { Effect, Layer } from "effect"
import { createCipheriv, createHash } from "node:crypto"
import { mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { parseArcArchive, parseArcSidebar } from "../../arc.ts"
import { Arc, bringCookies } from "../../arc-import.ts"
import { cookieKey } from "../../arc-profile.ts"

/** A Work space with pinned split views: one at the top, one stacked in a folder, and lone pages. */
export const ARC_SPLITS = join(import.meta.dirname, "../../fixtures/StorableSidebar.splits.json")

/** Work and Home spaces with Today tabs (a split among Work's), and an Archive of both and of neither. */
export const ARC_TODAY = {
	sidebar: join(import.meta.dirname, "../../fixtures/arc-today/StorableSidebar.json"),
	archive: join(import.meta.dirname, "../../fixtures/arc-today/StorableArchiveItems.json"),
}

/** A Home space on Arc's Default profile and a Work space on its Profile 5, each with a pinned tab of one site. */
export const ARC_PROFILES = join(import.meta.dirname, "../../fixtures/arc-profiles/StorableSidebar.json")

/** The key Arc's cookies are encrypted with here, from a made-up Keychain password. */
export const ARC_KEY = cookieKey("hunter2")

/** Writes `folder`'s cookies in Arc's `arcDir` as Arc keeps them: a `session` of the value given, by host. */
export const writeArcCookies = (arcDir: string, folder: string, sessions: Record<string, string>) => {
	const profile = join(arcDir, "User Data", folder)
	mkdirSync(profile, { recursive: true })
	const database = new DatabaseSync(join(profile, "Cookies"))
	database.exec(`
		CREATE TABLE meta (key TEXT, value TEXT);
		INSERT INTO meta VALUES ('version', '24');
		CREATE TABLE cookies (host_key TEXT, name TEXT, value TEXT, encrypted_value BLOB, path TEXT,
			expires_utc INTEGER, is_secure INTEGER, is_httponly INTEGER, has_expires INTEGER,
			samesite INTEGER, top_frame_site_key TEXT)`)
	const insert = database.prepare(
		"INSERT INTO cookies VALUES (?, 'session', '', ?, '/', 0, 1, 1, 0, 1, '')",
	)
	for (const [host, value] of Object.entries(sessions)) {
		const cipher = createCipheriv("aes-128-cbc", ARC_KEY, Buffer.alloc(16, " "))
		const plain = Buffer.concat([createHash("sha256").update(host).digest(), Buffer.from(value)])
		insert.run(host, Buffer.concat([Buffer.from("v10"), cipher.update(plain), cipher.final()]))
	}
	database.close()
}

const archiveOf = (archive: string | undefined) =>
	archive === undefined ? [] : (parseArcArchive(readFileSync(archive, "utf8"), Date.now()) ?? [])

/**
 * Arc with `sidebar` as its sidebar and `archive`, if given, as its Archive, no extensions, and no cookies but
 * those written in `arcDir` (`writeArcCookies`), if given; it never asks the Keychain.
 */
export const arcFrom = (sidebar: string, archive?: string, arcDir?: string) =>
	Layer.succeed(Arc, {
		directory: Effect.succeedNone,
		sidebarFile: Effect.succeedNone,
		readLibrary: () =>
			Effect.sync(() => {
				const library = parseArcSidebar(readFileSync(sidebar, "utf8"), () => null)
				if (library === null) throw new Error(`${sidebar} did not parse`)
				return ArcImport.cases.Ready.make({
					library: {
						...library,
						cookies: arcDir === undefined ? null : { count: 1, sites: 1 },
						extensions: [],
						archived: 0,
					},
				})
			}),
		readArchive: Effect.sync(() => ({ tabs: archiveOf(archive), faviconFor: () => null })),
		importCookies: (homes) =>
			arcDir === undefined
				? Effect.die(new Error("No cookies were offered"))
				: bringCookies(arcDir, readFileSync(sidebar, "utf8"), ARC_KEY, homes).pipe(
						Effect.provide(NodeServices.layer),
					),
	})
