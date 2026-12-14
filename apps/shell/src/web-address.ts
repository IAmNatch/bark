/** An address a page may be sent to: HTTP or HTTPS, never local files, internal URLs or embedded credentials. */
export const webAddress = (value: string) => {
	if (!URL.canParse(value)) return
	const url = new URL(value)
	if ((url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password) return url
}
