import { type EngineSession, type Page, SessionFailed } from "@bark/engine"
import { Effect, Option, Schema } from "effect"

// Only the live, non-opaque main document can receive a transfer. In
// particular, location.origin alone can also name a sandboxed document.
const WORLD = 16205
const matches = (origin: string) =>
	`window === top && location.origin === ${JSON.stringify(origin)} && globalThis.origin === location.origin`
const guarded = (origin: string, storage: "localStorage" | "sessionStorage", body: string) => `(() => {
 if (!(${matches(origin)})) return null
 const storage = window.${storage}
 ${body}
})()`
const decodeEntries = Schema.decodeUnknownEffect(Schema.Array(Schema.Tuple([Schema.String, Schema.String])))
const decodeKeys = Schema.decodeUnknownEffect(Schema.Array(Schema.String))
const failed = (cause: unknown) => new SessionFailed({ cause })
const read = (storage: "localStorage" | "sessionStorage") => (page: Page, origin: string) =>
	page
		.runIsolated(
			WORLD,
			guarded(
				origin,
				storage,
				`
 const entries = []
 for(let i=0;i<storage.length;i++){
   const key=storage.key(i)
   entries.push([key,storage.getItem(key)])
 }
 return entries
 `,
			),
		)
		.pipe(Effect.flatMap(decodeEntries), Effect.mapError(failed))

export const isolatedStorage: NonNullable<EngineSession["localStorage"]> = {
	read: read("localStorage"),
	apply: (page, origin, edits) =>
		page
			.runIsolated(
				WORLD,
				guarded(
					origin,
					"localStorage",
					`
 const applied=[]
 for(const [key,before,after] of ${JSON.stringify(edits)}){
   if(storage.getItem(key)!==before) continue
   if(after===null) storage.removeItem(key)
   else storage.setItem(key,after)
   applied.push(key)
 }
 return applied
 `,
				),
			)
			.pipe(
				Effect.flatMap(decodeKeys),
				Effect.map((keys) => new Set(keys)),
				Effect.mapError(failed),
			),
}

export const tabStorage: NonNullable<EngineSession["sessionStorage"]> = {
	read: read("sessionStorage"),
	prepare: (page, origin, entries, local) =>
		page
			.runIsolated(
				WORLD,
				`(() => {
 if (!(${matches(origin)})) return null
 ${
		entries.length
			? `const session = window.sessionStorage
 if (session.length === 0) {
   const written = []
   try {
     for (const [k,v] of ${JSON.stringify(entries)}) {
       session.setItem(k,v)
       written.push(k)
     }
   } catch {
     for (const k of written) session.removeItem(k)
   }
 }`
			: ""
 }
 ${
		local?.length
			? `const local = window.localStorage
 try {
   for (const [k,before,after] of ${JSON.stringify(local)}) {
     if (local.getItem(k) !== before) continue
     if (after === null) local.removeItem(k)
     else local.setItem(k,after)
   }
 } catch {}`
			: ""
 }
})()`,
				"nextDocument",
			)
			.pipe(Effect.asVoid, Effect.mapError(failed)),
	cancel: (page) =>
		page.runIsolated(WORLD, "", "nextDocument").pipe(Effect.asVoid, Effect.mapError(failed)),
}

const Observed = Schema.Struct({
	present: Schema.Struct({
		LocalStorage: Schema.optionalKey(Schema.Boolean),
		IndexedDB: Schema.optionalKey(Schema.Boolean),
		ServiceWorker: Schema.optionalKey(Schema.Boolean),
		CacheStorage: Schema.optionalKey(Schema.Boolean),
		FileSystem: Schema.optionalKey(Schema.Boolean),
	}),
	usage: Schema.optionalKey(Schema.Finite),
	quota: Schema.optionalKey(Schema.Finite),
	persisted: Schema.optionalKey(Schema.Boolean),
})

// No database, worker, file or cache contents leave the engine. A rejected
// observation is unknown and cannot erase the last successful observation.
const inspection = (condition: string) => `(async () => {
		const here = () => ${condition}
		if (!here()) return null
		const present = {}
		const report = {present}
		await Promise.allSettled([
			async () => { present.LocalStorage = localStorage.length > 0 },
			async () => { present.IndexedDB = (await indexedDB.databases()).length > 0 },
			async () => { present.ServiceWorker = (await navigator.serviceWorker.getRegistrations()).length > 0 },
			async () => { present.CacheStorage = (await caches.keys()).length > 0 },
			async () => { report.persisted = await navigator.storage.persisted() },
			async () => {
				const {usage, quota, usageDetails} = await navigator.storage.estimate()
				if (typeof usage === "number") report.usage = usage
				if (typeof quota === "number") report.quota = quota
				if (typeof usageDetails?.fileSystem === "number") present.FileSystem = usageDetails.fileSystem > 0
			},
		].map(read => read()))
		return here() ? { origin: location.origin, ...report } : null
	})()`

export const inspectStorage: NonNullable<EngineSession["inspectStorage"]> = (page, origin) =>
	page.runIsolated(WORLD, inspection(matches(origin)), "await").pipe(
		Effect.flatMap(Schema.decodeUnknownEffect(Observed)),
		Effect.map((report) => ({ origin, partition: null, ...report })),
		Effect.mapError(failed),
	)

// An embedding is an observation scope. It does not imply that either engine
// partitions storage by that exact key. Never use these records for replay.
const frameReport = Schema.decodeUnknownOption(Schema.Struct({ ...Observed.fields, origin: Schema.String }))
export const inspectFrames: NonNullable<EngineSession["inspectFrames"]> = (page, top) =>
	page
		.runInFrames(
			inspection(
				'window !== top && globalThis.origin === location.origin && (location.protocol === "https:" || location.protocol === "http:")',
			),
			false,
		)
		.pipe(
			Effect.map((rows) =>
				rows.flatMap((row) => {
					const decoded = frameReport(row)
					return Option.isSome(decoded) && decoded.value.origin !== top
						? [{ ...decoded.value, partition: "embedded:" + top }]
						: []
				}),
			),
			Effect.mapError(failed),
		)
