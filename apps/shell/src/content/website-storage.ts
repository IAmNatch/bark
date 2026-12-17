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
import { Effect, Exit, type Semaphore } from "effect"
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
	hooks?: {
		readonly onLocalPrepared?: (
			destination: EngineName,
			origin: string,
			edits: ReadonlyArray<readonly [string, string | null, string | null]>,
		) => void
		readonly onEvict?: () => void
	},
) => {
	let generation = 0
	let cached: ReadonlyArray<StorageLocation> | undefined
	const inspections = new Map<string, symbol>()
	const prepared = new Set<{
		readonly page: Page
		readonly destination: EngineName
		readonly origin: string
	}>()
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
	const prunePrepared = () => {
		for (const entry of prepared)
			if (entry.page.isDestroyed() || entry.page.url() !== "") prepared.delete(entry)
	}
	const hasPrepared = (destination: EngineName, origin: string) => {
		prunePrepared()
		for (const entry of prepared)
			if (entry.destination === destination && entry.origin === origin) return true
		return false
	}
	const cancelPrepared = (
		origin?: string,
		destination?: EngineName,
	): Effect.Effect<ReadonlySet<EngineName>> =>
		Effect.suspend(() => {
			prunePrepared()
			const targets = [...prepared].filter(
				(entry) =>
					(origin === undefined || entry.origin === origin) &&
					(destination === undefined || entry.destination === destination),
			)
			const failed = new Set<EngineName>()
			return Effect.forEach(
				targets,
				(entry) => {
					const cancel = sessions.get(entry.destination)?.sessionStorage?.cancel
					if (!cancel || entry.page.isDestroyed() || entry.page.url() !== "") {
						prepared.delete(entry)
						return Effect.void
					}
					return cancel(entry.page).pipe(
						Effect.timeout("2 seconds"),
						Effect.exit,
						Effect.flatMap((result) => {
							if (Exit.isSuccess(result)) {
								prepared.delete(entry)
								return Effect.void
							}
							failed.add(entry.destination)
							return Effect.logDebug("Could not cancel prepared storage")
						}),
					)
				},
				{ concurrency: "unbounded", discard: true },
			).pipe(Effect.as(failed))
		})
	const transfer = (
		destination: EngineName,
		url: string,
		entries: ReadonlyArray<readonly [string, string]>,
		local: ReadonlyArray<readonly [string, string | null, string | null]> = [],
		expectedGeneration: number = generation,
	): StorageTransfer | undefined => {
		const origin = webOrigin(url)
		const to = sessions.get(destination)?.sessionStorage
		if (
			!to ||
			!origin ||
			expectedGeneration !== generation ||
			(!entries.length && !local.length) ||
			blocked(destination, origin) ||
			Buffer.byteLength(JSON.stringify(entries)) > budget.originBytes ||
			Buffer.byteLength(JSON.stringify(local)) > budget.originBytes
		)
			return undefined
		let spent = false
		return (target) =>
			Effect.suspend(() => {
				if (
					spent ||
					expectedGeneration !== generation ||
					target.isDestroyed() ||
					target.url() !== "" ||
					blocked(destination, origin)
				)
					return Effect.void
				spent = true
				prunePrepared()
				const record = { page: target, destination, origin }
				prepared.add(record)
				if (local.length) hooks?.onLocalPrepared?.(destination, origin, local)
				return to.prepare(target, origin, entries, local.length ? local : undefined).pipe(
					Effect.timeout("2 seconds"),
					Effect.andThen(
						Effect.suspend(() => {
							if (
								(expectedGeneration !== generation || blocked(destination, origin)) &&
								!target.isDestroyed() &&
								target.url() === ""
							) {
								if (!to.cancel) {
									prepared.delete(record)
									return Effect.void
								}
								return to.cancel(target).pipe(
									Effect.timeout("2 seconds"),
									Effect.exit,
									Effect.flatMap((result) => {
										if (Exit.isSuccess(result)) {
											prepared.delete(record)
											return Effect.void
										}
										return Effect.logDebug("Could not cancel stale prepared storage")
									}),
								)
							}
							return Effect.void
						}),
					),
					Effect.catchCause(() =>
						// Keep `record` tracked on timeout or uncertain failure because the native
						// installation may still complete in the background; a subsequent clear will
						// issue `cancel` or `prunePrepared` will drop it once the page navigates/closes.
						Effect.logDebug("Tab storage unavailable"),
					),
				)
			})
	}
	const captureEntries = (
		name: EngineName,
		page: Page,
		url: string,
		destination: EngineName,
		expectedGeneration: number = generation,
	): Effect.Effect<ReadonlyArray<readonly [string, string]>> =>
		Effect.suspend(() => {
			const origin = webOrigin(url)
			const from = sessions.get(name)?.sessionStorage
			const to = sessions.get(destination)?.sessionStorage
			if (
				!from ||
				!to ||
				!origin ||
				expectedGeneration !== generation ||
				page.isDestroyed() ||
				webOrigin(page.url()) !== origin ||
				blocked(name, origin) ||
				blocked(destination, origin)
			)
				return Effect.succeed([])
			return from.read(page, origin).pipe(
				Effect.map((entries) =>
					!entries.length ||
					expectedGeneration !== generation ||
					page.isDestroyed() ||
					webOrigin(page.url()) !== origin ||
					Buffer.byteLength(JSON.stringify(entries)) > budget.originBytes
						? []
						: entries,
				),
				Effect.catchCause(() => Effect.succeed([])),
			)
		})
	const capture = (
		name: EngineName,
		page: Page,
		url: string,
		destination: EngineName,
	): Effect.Effect<StorageTransfer | undefined> =>
		Effect.suspend(() => {
			const started = generation
			return captureEntries(name, page, url, destination, started).pipe(
				Effect.map((entries) => transfer(destination, url, entries, [], started)),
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
				Effect.try({
					try: () => {
						const removed = db.evict(target)
						hooks?.onEvict?.()
						return removed
					},
					catch: (cause) => new SessionFailed({ cause }),
				}),
			),
	}
	return {
		service,
		inspect,
		inspectFrames,
		capture,
		captureEntries,
		transfer,
		cancelPrepared,
		hasPrepared,
		currentGeneration: () => generation,
		refresh,
		invalidate: () => {
			generation++
			inspections.clear()
			cached = undefined
		},
	}
}
