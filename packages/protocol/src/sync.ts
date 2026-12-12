import { Schema } from "effect"

/** Only the trusted Settings overlay can send these. Keep secrets out of ShellCommand and BrowserState. */
export const SyncPassphrase = Schema.String.check(Schema.isBetweenLength(12, 1024))
export const SyncRequest = Schema.TaggedUnion({
	Create: { passphrase: SyncPassphrase },
	Join: { passphrase: SyncPassphrase },
	Now: {},
	Disconnect: {},
})
export type SyncRequest = typeof SyncRequest.Type

export const SyncStatus = Schema.Struct({
	connected: Schema.Boolean,
	busy: Schema.Boolean,
	lastSync: Schema.NullOr(Schema.Finite),
	problem: Schema.NullOr(Schema.String),
})
export type SyncStatus = typeof SyncStatus.Type
