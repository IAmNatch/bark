/** Effect owns event encoding, entry IDs, ordering, duplicate suppression and conflict detection.
 * The encrypted files are the durable store. Each exchange stages a journal in memory so a failed
 * import cannot publish a partially applied batch or leave a second, plaintext journal on disk.
 */
import { Array as Arr, Effect, Layer, Schema } from "effect"
import { EventGroup, EventJournal, EventLog } from "effect/eventlog"
import { Reactivity } from "effect/reactivity"
import { editsSince, Item, Mutation, validateMutation } from "./items.ts"

const tag = "BarkItemChanged"
const group = EventGroup.empty.add({ tag, payload: Mutation, primaryKey: (change) => change.key })
const schema = EventLog.schema(group)
const event = group.events[tag]
if (!event) throw new Error("Missing Bark sync event")
const payloadCodec = event.payloadSchemaBinary
const decodePayload = Schema.decodeUnknownSync(payloadCodec)
const encodePayload = Schema.encodeSync(payloadCodec)

export const Entries = Schema.Array(EventJournal.Entry).check(Schema.isMaxLength(100000))
export type Entries = typeof Entries.Type
export const Checkpoint = Schema.Struct({ entries: Entries, applied: Schema.Array(Item) })
export type Checkpoint = typeof Checkpoint.Type

export interface Replica {
	readonly identity: EventLog.Identity["Service"]
	readonly previous: Checkpoint | null
	readonly remote: Entries
}

/** Authenticate at the folder boundary, then reject unknown tags, mismatched keys, ID collisions
 * and unsafe URLs before invoking any handler. Never forward unrecognized bytes to another device.
 */
const check = (entries: Entries) => {
	const seen = new Map<string, EventJournal.Entry>()
	const retired = new Set<string>()
	for (const entry of entries) {
		if (
			entry.event !== tag ||
			entry.id.length !== 16 ||
			(entry.id[6] ?? 0) >> 4 !== 7 ||
			((entry.id[8] ?? 0) & 192) !== 128
		)
			throw new Error("Invalid journal entry")
		const duplicate = seen.get(entry.idString)
		if (duplicate) {
			if (
				duplicate.primaryKey !== entry.primaryKey ||
				!Buffer.from(duplicate.payload).equals(entry.payload)
			)
				throw new Error("Conflicting journal IDs")
			continue
		}
		seen.set(entry.idString, entry)
		const change = decodePayload(entry.payload)
		validateMutation(change)
		if (change.key !== entry.primaryKey || !Buffer.from(encodePayload(change)).equals(entry.payload))
			throw new Error("Invalid event payload")
		if (change.value === null && change.key.startsWith("profile/")) retired.add(change.key.slice(8))
	}
	return retired
}

const replayEntries = Effect.fnUntraced(function* (entries: Entries) {
	if (!entries.length) return
	const journal = yield* EventJournal.EventJournal
	const registry = yield* EventLog.Registry
	const storeId = yield* EventLog.CurrentStoreId
	const replay = EventLog.makeReplayFromRemote({
		handlers: registry.handlers,
		storeId,
		identity: yield* EventLog.Identity,
		reactivity: yield* Reactivity.make,
		reactivityKeys: registry.reactivityKeys,
		logAnnotations: { service: "BarkSync", effect: "replay" },
	})
	// Each folder read is a complete, unordered set. There is no server sequence or long-lived cursor.
	yield* journal
		.writeFromRemote({
			remoteId: EventJournal.makeRemoteIdUnsafe(),
			entries: entries.map(
				(entry, remoteSequence) => new EventJournal.RemoteEntry({ entry, remoteSequence }),
			),
			effect: (batch) =>
				Effect.forEach(batch, replay, { discard: true }).pipe(
					Effect.mapError(
						(cause) => new EventJournal.EventJournalError({ method: "replay", cause }),
					),
				),
		})
		.pipe(journal.withLock(storeId))
})

export const reconcile = (replica: Replica, local: ReadonlyArray<Item>) =>
	Effect.suspend(() => {
		const { identity, previous, remote } = replica
		const projection = new Map<string, Mutation>()
		const heads = new Map<string, EventJournal.Entry>()
		const handlers = EventLog.group(group, (handlers) =>
			handlers.handle(tag, ({ entry, payload, conflicts }) =>
				Effect.sync(() => {
					// The journal sorts each batch and supplies any newer committed events for this key.
					if (conflicts.length) return
					projection.set(entry.primaryKey, payload)
					heads.set(entry.primaryKey, entry)
				}),
			),
		)
		const runtime = EventLog.layer(schema, handlers).pipe(
			Layer.provideMerge(
				Layer.merge(EventJournal.layerMemory, Layer.succeed(EventLog.Identity, identity)),
			),
		)
		return Effect.gen(function* () {
			const log = yield* EventLog.EventLog
			const retired = yield* Effect.try(() => check([...(previous?.entries ?? []), ...remote]))
			// Restore the local causal floor before assigning IDs to offline changes. On first join
			// replay the folder first so existing metadata and deletion markers win.
			yield* replayEntries(previous?.entries ?? remote)
			const edits = yield* Effect.try(() => editsSince(previous?.applied, local, projection, retired))
			if (Arr.isArrayNonEmpty(edits))
				yield* log.writeMany({
					schema,
					events: Arr.map(edits, (payload) => ({ event: tag, payload }) as const),
				})
			if (previous) yield* replayEntries(remote)
			// This projection needs only the latest committed entry for each key, including deletions.
			const entries = (yield* log.entries)
				.filter((entry) => heads.get(entry.primaryKey) === entry)
				.sort(EventJournal.Entry.Order)
			return {
				entries,
				changes: [...projection.values()].sort((a, b) =>
					a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
				),
			}
		}).pipe(Effect.provide(runtime))
	})
