/**
 * How a host's native process went, whichever engine it runs: its exit code, or the signal that ended it,
 * and the last it said on stderr. The supervisor that starts it again after a crash knows only this.
 */
export interface ProcessExit {
	readonly code: number | null
	readonly signal: NodeJS.Signals | null
	readonly stderr: ReadonlyArray<string>
}
