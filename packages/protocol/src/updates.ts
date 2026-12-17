/**
 * Bark's updates, as Arc's: checked quietly at launch and every few hours, downloaded in the background,
 * and then offered at the sidebar's foot as Restart to Update. A check the user asked for (Check for
 * Updates…) also says how it went: checking, downloading, up to date or what went wrong.
 */
import { Schema } from "effect"

export const UpdateStatus = Schema.TaggedUnion({
	/** Nothing to say: no check is running, or a quiet one found nothing. */
	Idle: {},
	Checking: {},
	/** An update was found and is downloading; its version is only known once it is in. */
	Downloading: {},
	/** A check the user asked for found nothing newer. It goes back to `Idle` after a few seconds. */
	UpToDate: {},
	/** The update is downloaded and installs on the next relaunch, or now with Restart to Update. */
	Ready: { version: Schema.String },
	/** A check the user asked for failed, with what to tell them. It goes back to `Idle` too. */
	Failed: { message: Schema.String },
})
export type UpdateStatus = typeof UpdateStatus.Type

export const UpdateState = Schema.Struct({
	/** The version running now. */
	version: Schema.String,
	status: UpdateStatus,
	/**
	 * Whether the user asked for this check, so the sidebar shows how it goes. A quiet check only ever
	 * shows `Ready`.
	 */
	manual: Schema.Boolean,
})
export type UpdateState = typeof UpdateState.Type

/**
 * A row of the "Bark updated!" card, as in Arc's card after an update: the release's notes, and a star on
 * GitHub until that row is pressed once (Bark cannot see who starred, so the press stands in for it).
 */
export const UpdatedCardRow = Schema.Literals(["WhatsNew", "Star"])
export type UpdatedCardRow = typeof UpdatedCardRow.Type

/** The card at the sidebar's foot after Bark relaunched into a newer version, until its ✕ is pressed. */
export const UpdatedCard = Schema.Struct({
	/** The version Bark updated to, whose notes What's new opens. */
	version: Schema.String,
	rows: Schema.Array(UpdatedCardRow),
})
export type UpdatedCard = typeof UpdatedCard.Type

/** An update check owns its feed until it finishes downloading or reports a result. */
export const updateBusy = UpdateStatus.isAnyOf(["Checking", "Downloading"])

/** What the sidebar's foot says about updates now, or `null` for nothing. */
export const updateShown = ({ status, manual }: UpdateState): UpdateStatus | null =>
	UpdateStatus.matchOrElse(status, { Ready: (ready) => ready, Idle: () => null }, (other) =>
		manual ? other : null,
	)
