import { SyncHost } from "./host.ts"
import { SyncRequest, type SyncStatus, type ProfileId } from "@bark/protocol"
import { Data, Effect } from "effect"
import type { ProfileMeta } from "../profiles.ts"
import { Item, itemKey, sameItems } from "./items.ts"
import { reconcile } from "./journal.ts"
import { materialize, type Model, snapshot } from "./model.ts"
import { configured, connect, disconnect, resume, ensureNewProfile, type Session } from "./vault.ts"

interface Restored {
	readonly sidebarsMissing: ReadonlySet<ProfileId>
	readonly profiles: boolean
	readonly themes: boolean
	readonly layout: boolean
}

/** A missing or partially recovered file on launch isn't evidence of a deliberate deletion. */
const reliable = (restored: Restored) =>
	Item.matchOrElse(
		{
			Profile: () => restored.profiles,
			Appearance: () => restored.profiles,
			Theme: () => restored.themes,
			AddressBar: () => restored.layout,
			ConfirmQuit: () => restored.layout,
		},
		({ profile }) => restored.profiles && !restored.sidebarsMissing.has(profile),
	)

interface Options {
	readonly restored: Restored
	readonly root: string
	readonly available: () => boolean
	readonly model: () => Model
	readonly addProfile: (meta: ProfileMeta) => Effect.Effect<void>
	readonly apply: (plan: ReturnType<typeof materialize>) => void
	readonly persist: () => Effect.Effect<boolean>
	readonly publish: (status: SyncStatus) => void
}

class SyncFailed extends Data.TaggedError("SyncFailed")<{}> {}
const failed = () => new SyncFailed()
const io = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: failed })
const message = "Couldn’t sync. Check folder access, downloaded files and your system key store, then retry."
const off: SyncStatus = { connected: false, busy: false, lastSync: null, problem: null }

export const makeSync = Effect.fnUntraced(function* (options: Options) {
	const host = yield* SyncHost
	const { root, available, model, addProfile, apply, persist, publish } = options
	let status = off
	let first = true
	const update = (patch: Partial<SyncStatus>) => {
		status = { ...status, ...patch }
		publish(status)
	}
	if (host === null) return () => Effect.void
	const isConnected = io(() => configured(root)).pipe(Effect.orElseSucceed(() => true))
	update({ connected: yield* isConnected })
	const restoredReliably = reliable(options.restored)

	const exchange = Effect.fnUntraced(function* (session: Session) {
		if (!available()) return
		const { previous, commit } = session
		const added = new Set<ProfileId>()
		const recover = first && previous ? previous.applied.filter((item) => !restoredReliably(item)) : []
		const keys = new Set(recover.map(itemKey))
		const capture = () => {
			const current = model()
			return snapshot({
				...current,
				profiles: current.profiles.filter((owner) => !added.has(owner.id)),
			})
		}
		const plan = Effect.gen(function* () {
			const local = yield* Effect.try({ try: capture, catch: failed })
			// Recover only affected records, keeping new local pins and unrelated offline edits.
			const restored = recover.length
				? [...local.filter((item) => !keys.has(itemKey(item))), ...recover]
				: local
			const { entries, changes } = yield* reconcile(session, restored).pipe(Effect.mapError(failed))
			const next = yield* Effect.try({ try: () => materialize(changes), catch: failed })
			return { entries, next, local }
		})
		let result = yield* plan
		const missing = result.next.metas.filter(
			(meta) => !model().profiles.some((owner) => owner.id === meta.id),
		)
		for (const meta of missing) yield* io(() => ensureNewProfile(root, meta.id))
		for (const meta of missing) {
			if (!available()) return
			yield* addProfile(meta)
			added.add(meta.id)
		}
		if (!available()) return
		// Starting sessions can yield. Include any edits made while they were opening.
		if (added.size) result = yield* plan
		const { entries, next } = result
		if (!available()) return
		// Event replay can yield. Never replace a sidebar edited during this exchange.
		const current = yield* Effect.try({ try: capture, catch: failed })
		if (!sameItems(result.local, current)) return yield* failed()
		if (
			recover.length ||
			!previous ||
			previous.entries.length !== entries.length ||
			previous.entries.some((entry, i) => entry.idString !== entries[i]?.idString) ||
			added.size
		) {
			apply(next)
			const applied: ReadonlyArray<Item> = yield* Effect.try({
				try: () => snapshot(model()),
				catch: failed,
			})
			if (!(yield* persist())) return yield* failed()
			yield* io(() => commit({ entries, applied }))
		} else yield* io(() => commit(previous))
		first = false
		update({ connected: true, lastSync: Date.now(), problem: null })
	})

	const run = (task: Effect.Effect<void, SyncFailed>, problem = message) => {
		update({ busy: true, problem: null })
		return task.pipe(
			Effect.catchTag("SyncFailed", () =>
				Effect.map(isConnected, (connected) =>
					update({ connected, problem: connected ? message : problem }),
				),
			),
			Effect.ensuring(Effect.sync(() => update({ busy: false }))),
		)
	}

	const setup = (passphrase: string, create: boolean, problem: string) => {
		if (status.connected) return Effect.void
		return run(
			Effect.gen(function* () {
				const parent = yield* io(() => host.choose(create))
				if (!parent || !available()) return
				const session = yield* io(() => connect(root, host, parent, passphrase, create))
				yield* exchange(session)
			}),
			problem,
		)
	}

	const now = io(() => resume(root, host)).pipe(Effect.flatMap(exchange))
	const disconnectDevice = io(() => disconnect(root)).pipe(Effect.map(() => update(off)))

	return (request: SyncRequest) =>
		Effect.suspend(() => {
			if (!available() || status.busy) return Effect.void
			return SyncRequest.match(request, {
				Create: ({ passphrase }) =>
					setup(
						passphrase,
						true,
						"Couldn’t create Bark Sync. Choose a writable folder without an existing Bark Sync folder and unlock your key store.",
					),
				Join: ({ passphrase }) =>
					setup(
						passphrase,
						false,
						"Couldn’t join. Check your passphrase and choose the folder containing Bark Sync.",
					),
				Now: () => (status.connected ? run(now) : Effect.void),
				Disconnect: () => (status.connected ? run(disconnectDevice) : Effect.void),
			})
		})
})
