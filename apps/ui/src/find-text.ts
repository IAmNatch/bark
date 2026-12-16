/**
 * What the find bar says of a search: `3 of 12` once Chromium has selected a match, the count alone
 * before it has, `No matches`, and nothing while the field is empty or the page has not answered yet.
 * An engine that only says whether there is a match (`uncounted`) gets no numbers: the page shows the match.
 */
export const findCount = (
	query: string,
	searched: boolean,
	matches: number,
	active: number,
	uncounted = false,
): string => {
	if (query === "" || !searched) return ""
	if (matches === 0) return "No matches"
	if (uncounted) return ""
	if (active === 0) return matches === 1 ? "1 match" : `${matches} matches`
	return `${active} of ${matches}`
}
