import {
	type EngineName,
	type EngineSession,
	type Page,
	type StorageObservation,
	type StorageTransfer,
	type WebsiteStorage,
	SessionFailed,
} from "@bark/engine"
import { StorageKind, type StorageLocation } from "@bark/protocol"
import { Effect, type Semaphore } from "effect"
import type { SiteDatabase } from "./site-database.ts"

export const webOrigin = (url: string) => {
	if (!URL.canParse(url)) return undefined
	const { origin, protocol } = new URL(url)
	return protocol === "https:" || protocol === "http:" ? origin : undefined
}

// Budget the encrypted replicas, including their checkpoints. Native quotas
// describe a different store and are reported separately for each engine.
export const defaultBudget = { profileBytes: 256 * 1024 * 1024, originBytes: 32 * 1024 * 1024 }
export const websiteStorage = (
	db: SiteDatabase,
	sessions: ReadonlyMap<EngineName, EngineSession>,
	lock: Semaphore.Semaphore,
	blocked: (name: EngineName, origin: string) => boolean,
	budget: WebsiteStorage["budget"],
	changed?: () => void,
) => {
	let generation = 0
	let cached: ReadonlyArray<StorageLocation> | undefined
	const inspections = new Map<string, symbol>()
	const inventory = (url?: string): ReadonlyArray<StorageLocation> => {
		if (url === undefined)
			return (cached ??= db
				.inventory()
				.sort((a, b) => a.origin.localeCompare(b.origin) || a.engine.localeCompare(b.engine)))
		const origin = webOrigin(url)
		return origin ? db.inventory(origin) : []
	}
	const report = (name: string, row: StorageObservation) => {
		const { origin, partition, present } = row
		if (webOrigin(origin) !== origin || blocked(name, origin)) return
		const before = db
			.inventory(origin)
			.find((each) => each.engine === name && each.partition === partition)
		const kinds = StorageKind.literals.filter((kind) => present[kind] ?? before?.kinds.includes(kind))
		const next: StorageLocation = {
			...before,
			engine: name,
			origin,
			partition,
			kinds,
			...(row.usage !== undefined && { usage: row.usage }),
			...(row.quota !== undefined && { quota: row.quota }),
			...(row.persisted !== undefined && { persisted: row.persisted }),
		}
		if (!before && !kinds.length && !next.usage && !next.persisted) return
		if (JSON.stringify(next) === JSON.stringify(before)) return
		db.record(next)
		cached = undefined
		changed?.()
	}
	const refresh = Effect.forEach(
		[...sessions],
		([name, session]) => {
			const scan = session.storageInventory
			if (!scan) return Effect.void
			return Effect.suspend(() => {
				const started = generation
				return scan.pipe(
					Effect.timeout("5 seconds"),
					Effect.tap((rows) =>
						Effect.sync(() => {
							if (started === generation) for (const row of rows) report(name, row)
						}),
					),
					Effect.catchCause(() => Effect.logDebug("Storage inventory unavailable")),
				)
			})
		},
		{ concurrency: "unbounded", discard: true },
	)
	const inspect = (name: EngineName, page: Page) =>
		Effect.suspend(() => {
			const check = sessions.get(name)?.inspectStorage
			const origin = webOrigin(page.url())
			if (!check || !origin || page.isDestroyed() || blocked(name, origin)) return Effect.void
			const key = name + "/" + origin
			const ticket = Symbol()
			inspections.set(key, ticket)
			return check(page, origin).pipe(
				Effect.timeout("2 seconds"),
				Effect.tap((row) =>
					Effect.sync(() => {
						if (
							inspections.get(key) === ticket &&
							row.origin === origin &&
							row.partition === null &&
							!page.isDestroyed() &&
							webOrigin(page.url()) === origin
						)
							report(name, row)
					}),
				),
				Effect.ensuring(
					Effect.sync(() => {
						if (inspections.get(key) === ticket) inspections.delete(key)
					}),
				),
				Effect.catchCause(() => Effect.logDebug("Storage observation unavailable")),
				Effect.asVoid,
			)
		})
	// A tab handoff is never serialized into profile or tab history. The caller
	// can spend it once, on the replacement page in the same profile.
	const capture = (
		name: EngineName,
		page: Page,
		url: string,
		destination: EngineName,
	): Effect.Effect<StorageTransfer | undefined> =>
		Effect.suspend(() => {
			const origin = webOrigin(url)
			const from = sessions.get(name)?.sessionStorage
			const to = sessions.get(destination)?.sessionStorage
			const started = generation
			if (
				!from ||
				!to ||
				!origin ||
				page.isDestroyed() ||
				webOrigin(page.url()) !== origin ||
				blocked(name, origin) ||
				blocked(destination, origin)
			)
				return Effect.undefined
			return from.read(page, origin).pipe(
				Effect.map((entries) => {
					if (
						!entries.length ||
						started !== generation ||
						page.isDestroyed() ||
						webOrigin(page.url()) !== origin ||
						Buffer.byteLength(JSON.stringify(entries)) > budget.originBytes
					)
						return undefined
					let spent = false
					const transfer: StorageTransfer = (target) =>
						Effect.suspend(() => {
							if (
								spent ||
								started !== generation ||
								target.isDestroyed() ||
								target.url() !== "" ||
								blocked(destination, origin)
							)
								return Effect.void
							spent = true
							return to.prepare(target, origin, entries).pipe(
								Effect.timeout("2 seconds"),
								Effect.catchCause(() => Effect.logDebug("Tab storage unavailable")),
							)
						})
					return transfer
				}),
				Effect.catchCause(() => Effect.undefined),
			)
		})
	const inspectFrames = (name: string, page: Page) =>
		Effect.suspend(() => {
			const read = sessions.get(name)?.inspectFrames
			const top = webOrigin(page.url())
			const started = generation
			if (!read || !top || page.isDestroyed() || blocked(name, top)) return Effect.void
			return read(page, top).pipe(
				Effect.timeout("4 seconds"),
				Effect.tap((rows) =>
					Effect.sync(() => {
						if (started !== generation || page.isDestroyed() || webOrigin(page.url()) !== top)
							return
						for (const row of rows) if (row.partition !== null) report(name, row)
					}),
				),
				Effect.catchCause(() => Effect.logDebug("Frame storage unavailable")),
				Effect.asVoid,
			)
		})
	const service: WebsiteStorage = {
		refresh,
		inventory,
		budget,
		usage: db.usage,
		evict: (target) =>
			lock.withPermits(1)(
				Effect.try({ try: () => db.evict(target), catch: (cause) => new SessionFailed({ cause }) }),
			),
	}
	return {
		service,
		inspect,
		inspectFrames,
		capture,
		refresh,
		invalidate: () => {
			generation++
			inspections.clear()
			cached = undefined
		},
	}
}
