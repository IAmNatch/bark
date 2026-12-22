import { Result } from "effect"

interface Named {
	readonly id: string
	readonly name: string
	readonly private: boolean
}

/**
 * The profile an agent names, by its name in any case or by its id, or why there is none to use. The
 * Private profile is not theirs to open anything in, so its name finds nothing.
 */
export const profileNamed = <P extends Named>(
	profiles: ReadonlyArray<P>,
	named: string,
): Result.Result<P, string> => {
	const usable = profiles.filter((each) => !each.private)
	const byId = usable.find((each) => each.id === named)
	if (byId !== undefined) return Result.succeed(byId)
	const wanted = named.trim().toLowerCase()
	const [first, ...others] = usable.filter((each) => each.name.trim().toLowerCase() === wanted)
	if (first === undefined)
		return Result.fail(`No profile ${named}. There is ${usable.map((each) => each.name).join(", ")}`)
	return others.length === 0
		? Result.succeed(first)
		: Result.fail(`${others.length + 1} profiles are called ${named}: pass the id state gives`)
}
