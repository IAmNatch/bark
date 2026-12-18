import { StorageLocation } from "@bark/protocol"
import { Schema } from "effect"
import type { DatabaseSync } from "node:sqlite"

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(StorageLocation))
const pendingKey = "pending"
export const siteKey = (origin: string) => "site:" + origin
export type SiteDatabase = ReturnType<typeof siteDatabase>

// Origin, partition and engine names stay inside authenticated ciphertext.
// The journal is never counted against the mirror budget or evicted.
export const siteDatabase = (
	db: DatabaseSync,
	crypto: {
		index: (key: string) => string
		seal: (id: string, value: string) => Uint8Array
		open: (id: string, value: Uint8Array) => string
	},
) => {
	const { index, seal, open } = crypto
	db.exec(`
		CREATE TABLE IF NOT EXISTS sites (key TEXT PRIMARY KEY, sealed BLOB NOT NULL);
		CREATE TABLE IF NOT EXISTS mirrors (age INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT UNIQUE, safe INTEGER);
		CREATE TABLE IF NOT EXISTS inventory (key TEXT PRIMARY KEY, origin TEXT NOT NULL, embedding TEXT, sealed BLOB NOT NULL);
		CREATE INDEX IF NOT EXISTS inventory_origin ON inventory(origin);
		CREATE INDEX IF NOT EXISTS inventory_embedding ON inventory(embedding);
	`)
	const atomic = <A>(write: () => A) => {
		db.exec("BEGIN")
		try {
			const result = write()
			db.exec("COMMIT")
			return result
		} catch (error) {
			db.exec("ROLLBACK")
			throw error
		}
	}
	const put = db.prepare("INSERT OR REPLACE INTO sites VALUES (?,?)")
	const touch = db.prepare("INSERT OR REPLACE INTO mirrors (key, safe) VALUES (?,?)")
	const forget = (key: string) => {
		db.prepare("DELETE FROM sites WHERE key=?").run(key)
		db.prepare("DELETE FROM mirrors WHERE key=?").run(key)
	}
	const bytes = db.prepare("SELECT coalesce(sum(length(sealed)),0) AS bytes FROM sites WHERE key != ?")
	const usage = () => Number(bytes.get(index(pendingKey))?.["bytes"])
	const trim = (target: number, keep?: string) => {
		let used = usage()
		if (used <= target) return { used, evicted: 0 }
		let evicted = 0
		const oldest = db.prepare(
			"SELECT sites.key, length(sealed) AS bytes FROM mirrors JOIN sites USING(key) WHERE safe=1 ORDER BY age",
		)
		for (const row of oldest.all()) {
			const key = String(row["key"])
			if (key === keep) continue
			forget(key)
			evicted++
			used -= Number(row["bytes"])
			if (used <= target) break
		}
		return { used, evicted }
	}
	const journal = (value: string) => put.run(index(pendingKey), seal(pendingKey, value))
	const readRow = db.prepare("SELECT sealed FROM sites WHERE key=?")
	const list = db.prepare("SELECT key,sealed FROM inventory")
	const byOrigin = db.prepare("SELECT key,sealed FROM inventory WHERE origin=?")
	return {
		usage,
		evict: (target: number) =>
			atomic(() => {
				if (!Number.isSafeInteger(target) || target < 0)
					throw new RangeError("Invalid storage budget")
				return usage() - trim(target).used
			}),
		read: (key: string) => {
			const value = readRow.get(index(key))?.["sealed"]
			return value instanceof Uint8Array ? open(key, value) : undefined
		},
		savePending: (value: string) => {
			journal(value)
		},
		mirror: (key: string, value: string, safe: boolean, limit: number, unchanged: boolean) =>
			atomic(() => {
				const id = index(key)
				if (!unchanged) put.run(id, seal(key, value))
				touch.run(id, Number(safe))
				if (!unchanged) {
					const trimmed = trim(limit, id)
					if (trimmed.used > limit) throw new RangeError("Profile mirror budget exhausted")
					return trimmed.evicted > 0
				}
				return false
			}),
		clear: (pending: string, origin?: string) =>
			atomic(() => {
				if (origin === undefined)
					db.exec("DELETE FROM sites; DELETE FROM mirrors; DELETE FROM inventory")
				else {
					forget(index(siteKey(origin)))
					db.prepare("DELETE FROM inventory WHERE origin=? OR embedding=?").run(
						index(origin),
						index(origin),
					)
				}
				journal(pending)
			}),
		inventory: (origin?: string) => {
			const rows = origin === undefined ? list.all() : byOrigin.all(index(origin))
			const result: StorageLocation[] = []
			for (const { key, sealed } of rows) {
				if (typeof key !== "string" || !(sealed instanceof Uint8Array)) continue
				try {
					const row = decode(open("inventory:" + key, sealed))
					if (!origin || row.origin === origin) result.push(row)
				} catch {
					// Observations are hints. One broken row is repaired on the next visit.
					continue
				}
			}
			return result
		},
		record: (row: StorageLocation) => {
			const key = index(JSON.stringify([row.engine, row.origin, row.partition]))
			if (!row.kinds.length && !row.usage && !row.persisted)
				db.prepare("DELETE FROM inventory WHERE key=?").run(key)
			else
				db.prepare("INSERT OR REPLACE INTO inventory VALUES (?,?,?,?)").run(
					key,
					index(row.origin),
					row.partition?.startsWith("embedded:") ? index(row.partition.slice(9)) : null,
					seal("inventory:" + key, JSON.stringify(row)),
				)
		},
	}
}
