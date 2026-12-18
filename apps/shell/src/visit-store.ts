/** Durable, per-profile visit log. history.json remains a bounded palette cache. */
import { DatabaseSync } from "node:sqlite"
import { chmodSync } from "node:fs"
import { join } from "node:path"
import { Schema } from "effect"
import {
	History,
	type HistoryEntry,
	isRemembered,
	MAX_HISTORY,
	VISITS_PER_PAGE,
	type VisitFilter,
	type VisitPage,
} from "@bark/protocol"

export const JOURNAL = "visits.sqlite"
export interface IncomingVisit {
	readonly key: string
	readonly source: string
	readonly instant?: string
	readonly url: string
	readonly title: string
	readonly us: number
	readonly hidden: boolean
}

const fold = (text: string) => text.normalize("NFC").toLowerCase()
const searchable = (title: string, url: string) => {
	let decoded = ""
	try {
		decoded = decodeURI(url)
	} catch {
		/* malformed escapes remain searchable verbatim */
	}
	return fold(title + "\n" + url + (decoded && decoded !== url ? "\n" + decoded : ""))
}
const decodeCache = Schema.decodeUnknownSync(History)
const decodeRows = Schema.decodeUnknownSync(
	Schema.Array(
		Schema.Struct({
			id: Schema.Int,
			url: Schema.String,
			title: Schema.String,
			at: Schema.Finite,
			source: Schema.String,
			hidden: Schema.Int,
		}),
	),
)
const countOf = Schema.decodeUnknownSync(Schema.Struct({ total: Schema.Int }))
const removedUrl = Schema.decodeUnknownOption(Schema.Struct({ url: Schema.String }))
/** Clamps a millisecond boundary to a safe SQLite microsecond integer without overflowing JS Number. */
const boundUs = (ms: number | null, fallback: number): number => {
	if (ms === null || !Number.isFinite(ms)) return fallback
	const us = Math.trunc(ms) * 1000
	if (!Number.isSafeInteger(us)) return ms < 0 ? Number.MIN_SAFE_INTEGER : Number.MAX_SAFE_INTEGER
	return us
}

export function openVisitStore(dir: string, legacy: History) {
	const file = join(dir, JOURNAL)
	const db = new DatabaseSync(file)
	const atomic = <T>(fn: () => T) => {
		db.exec("BEGIN IMMEDIATE")
		try {
			const result = fn()
			db.exec("COMMIT")
			return result
		} catch (error) {
			db.exec("ROLLBACK")
			throw error
		}
	}
	try {
		chmodSync(file, 0o600)
		// Visits and title updates run on the shell's main loop: WAL + NORMAL avoids blocking
		// every navigation on a full fsync, while explicit deletions checkpoint to purge erased bytes.
		db.exec(`PRAGMA journal_mode=WAL;
			PRAGMA synchronous=NORMAL;
			PRAGMA busy_timeout=3000;
			PRAGMA secure_delete=ON;
			CREATE TABLE IF NOT EXISTS visits (
				id INTEGER PRIMARY KEY AUTOINCREMENT, origin_key TEXT UNIQUE,
				source TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
				us INTEGER NOT NULL, hidden INTEGER NOT NULL, search TEXT NOT NULL,
				weight INTEGER NOT NULL DEFAULT 1
			) STRICT;
			CREATE INDEX IF NOT EXISTS visits_time ON visits(us DESC,id DESC);
			CREATE INDEX IF NOT EXISTS visits_url ON visits(url,us DESC);
			CREATE INDEX IF NOT EXISTS visits_visible_url ON visits(hidden,url,us DESC,id DESC);
			CREATE INDEX IF NOT EXISTS visits_legacy ON visits(url,us) WHERE source='Legacy';
		`)
		const insert = db.prepare(
			"INSERT INTO visits(origin_key,source,url,title,us,hidden,search,weight) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(origin_key) DO NOTHING",
		)
		// Old Bark had only a last-seen timestamp and count for each address.
		// Never invent the missing visit times, even on a subsequent migration.
		if (db.prepare("PRAGMA user_version").get()?.user_version === 0)
			atomic(() => {
				for (const entry of legacy)
					if (isRemembered(entry.url)) {
						insert.run(
							null,
							"Legacy",
							entry.url,
							entry.title,
							Math.round(entry.lastVisit * 1000),
							0,
							searchable(entry.title, entry.url),
							entry.visits ?? 1,
						)
					}
				db.exec("PRAGMA user_version=1")
			})
		const reconcile = db.prepare(
			"DELETE FROM visits WHERE source='Legacy' AND url=? AND us BETWEEN ? AND ?",
		)
		const knownVisit = db.prepare("SELECT 1 FROM visits WHERE origin_key >= ? AND origin_key < ? LIMIT 1")
		const discardSummary = db.prepare("DELETE FROM visits WHERE origin_key=?")
		const rewrite = db.prepare("UPDATE visits SET url=?, title=?, search=? WHERE id=? AND source='Bark'")
		const describe = db.prepare(
			"UPDATE visits SET title=?,search=? WHERE url=? AND source='Bark' AND id=?",
		)
		return {
			close: () => db.close(),
			importVisits: (visits: Iterable<IncomingVisit>) =>
				atomic(() => {
					let added = 0
					for (const visit of visits) {
						const { url, title, us, key, source, hidden } = visit
						// A URL-only summary stands in for missing visit records at this instant.
						// Never merge distinct Chromium visit IDs, even in the same microsecond.
						if (visit.instant) {
							if (key === visit.instant) {
								// ';' is ASCII ':' + 1, so this prefix range uses the UNIQUE index on origin_key.
								if (knownVisit.get(visit.instant + ":", visit.instant + ";")) continue
							} else discardSummary.run(visit.instant)
						}
						const result = insert.run(
							key,
							source,
							url,
							title,
							us,
							Number(hidden),
							searchable(title, url),
							1,
						)
						if (result.changes) {
							const ms = Math.floor(us / 1000) * 1000
							// The old importer rounded Chromium timestamps down to a millisecond.
							reconcile.run(url, ms, ms + 999)
							added++
						}
					}
					return added
				}),
			record: (url: string, title: string, ms: number, replace?: number) => {
				if (!isRemembered(url)) return
				const text = searchable(title, url)
				if (replace !== undefined && rewrite.run(url, title, text, replace).changes) return replace
				return Number(
					insert.run(null, "Bark", url, title, Math.round(ms * 1000), 0, text, 1).lastInsertRowid,
				)
			},
			describe: (url: string, title: string, id: number) => {
				if (title && isRemembered(url)) describe.run(title, searchable(title, url), url, id)
			},
			remove: (id: number): string | undefined => {
				const row = removedUrl(db.prepare("DELETE FROM visits WHERE id=? RETURNING url").get(id))
				if (row._tag === "Some") {
					db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
					return row.value.url
				}
				return undefined
			},
			/** Every visit to `url`, as the palette's Delete Suggestion forgets the page. */
			forget: (url: string) => {
				const result = db.prepare("DELETE FROM visits WHERE url=?").run(url)
				if (result.changes) db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
				return result
			},
			clear: (since: number) => {
				if (since === -Infinity) db.exec("DELETE FROM visits")
				else db.prepare("DELETE FROM visits WHERE us>=?").run(Math.floor(since * 1000))
				db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
			},
			/** Refill the palette after imports and deletions. The journal has no retention limit. */
			recent: (previous: History): History => {
				const icons = new Map(previous.map((e) => [e.url, e.favicon]))
				const rows = decodeCache(
					db
						.prepare(`WITH latest AS (
					SELECT url,max(us) AS newest,sum(weight) AS visits FROM visits
					WHERE hidden=0 AND (url LIKE 'http://%' OR url LIKE 'https://%')
					GROUP BY url ORDER BY newest DESC LIMIT ?)
					SELECT url, coalesce(
						(SELECT title FROM visits v WHERE v.url=latest.url AND hidden=0 AND title!='' ORDER BY us DESC,id DESC LIMIT 1),
						''
					) AS title,
					NULL AS favicon, newest/1000 AS lastVisit, visits FROM latest ORDER BY newest DESC`)
						.all(MAX_HISTORY),
				)
				return rows.map((row): HistoryEntry => ({ ...row, favicon: icons.get(row.url) ?? null }))
			},
			page: (filter: VisitFilter): Pick<VisitPage, "total" | "offset" | "rows"> => {
				const parts = ["us>=?", "us<?"]
				const values: Array<number | string> = [
					boundUs(filter.from, Number.MIN_SAFE_INTEGER),
					boundUs(filter.until, Number.MAX_SAFE_INTEGER),
				]
				if (!filter.includeHidden) parts.push("hidden=0")
				const query = fold(filter.text.trim())
				if (query) {
					parts.push("instr(search,?)>0")
					values.push(query)
				}
				const where = parts.join(" AND ")
				const { total } = countOf(
					db.prepare("SELECT count(*) AS total FROM visits WHERE " + where).get(...values),
				)
				const offset = Math.max(
					0,
					Math.min(filter.offset, Math.floor((total - 1) / VISITS_PER_PAGE) * VISITS_PER_PAGE),
				)
				const rows = decodeRows(
					db
						.prepare(`SELECT id,url,title,us/1000 AS at,source,hidden FROM visits WHERE ${where}
					ORDER BY us DESC,id DESC LIMIT ? OFFSET ?`)
						.all(...values, VISITS_PER_PAGE, offset),
				)
				return { total, offset, rows: rows.map((row) => ({ ...row, hidden: !!row.hidden })) }
			},
		}
	} catch (error) {
		db.close()
		throw error
	}
}
export type VisitStore = ReturnType<typeof openVisitStore>
