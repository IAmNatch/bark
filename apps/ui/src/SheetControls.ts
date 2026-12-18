/** The choice an arrow key moves to from `selected`, round from the last to the first and back. */
export const steppedChoice = <A extends string>(choices: ReadonlyArray<A>, selected: A, key: string) => {
	const step =
		key === "ArrowRight" || key === "ArrowDown" ? 1 : key === "ArrowLeft" || key === "ArrowUp" ? -1 : 0
	if (step === 0) return undefined
	const at = choices.indexOf(selected)
	return choices[(at + step + choices.length) % choices.length]
}
