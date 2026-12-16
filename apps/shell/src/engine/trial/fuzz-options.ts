/**
 * The smoke run's fuzz mode, as `scripts/rune.ts` passes it on from `bun run dev --fuzz --seed N
 * --minutes M [--steps K]`: nothing when the run is not fuzzing.
 */
export interface FuzzOptions {
	readonly seed: number
	readonly minutes: number
	readonly steps: number | undefined
}

const numberIn = (value: string | undefined) => {
	const parsed = value === undefined || value === "" ? Number.NaN : Number(value)
	return Number.isFinite(parsed) ? parsed : undefined
}

export const fuzzOptions = (env: Readonly<Record<string, string | undefined>>): FuzzOptions | undefined => {
	const seed = numberIn(env.BARK_FUZZ_SEED)
	if (seed === undefined) return undefined
	return { seed, minutes: numberIn(env.BARK_FUZZ_MINUTES) ?? 1, steps: numberIn(env.BARK_FUZZ_STEPS) }
}

/**
 * The fuzz mode's options among a command line's arguments, as the environment the smoke run reads: a
 * seed of its own, said on the console, when none is given.
 */
export const fuzzEnvironment = (args: ReadonlyArray<string>): Record<string, string> | undefined => {
	if (!args.includes("--fuzz")) return undefined
	const after = (flag: string) => {
		const at = args.indexOf(flag)
		return at === -1 ? undefined : args[at + 1]
	}
	const seed = numberIn(after("--seed")) ?? Math.floor(Math.random() * 2 ** 31)
	return {
		BARK_FUZZ_SEED: String(seed),
		BARK_FUZZ_MINUTES: String(numberIn(after("--minutes")) ?? 1),
		...(numberIn(after("--steps")) !== undefined && {
			BARK_FUZZ_STEPS: String(numberIn(after("--steps"))),
		}),
	}
}
