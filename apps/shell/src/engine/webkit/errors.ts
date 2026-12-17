/**
 * WebKit's load failures in the terms the browser knows them by: Chromium's net errors
 * (`net/base/net_error_list.h`), which the error page has words for (`page-problem.ts` in the UI).
 */

/** Chromium's `ERR_ABORTED`: the load was stopped, and there is nothing to say. */
export const ABORTED = -3
/** Chromium's `ERR_FAILED`, for a failure with no closer name. */
const FAILED = -2

/** `NSURLErrorDomain`'s codes that Chromium has a name for. */
const URL_ERRORS = new Map<number, number>([
	[-999, ABORTED], // cancelled: the load was stopped
	[-1000, -109], // bad URL: the address cannot be reached
	[-1001, -118], // timed out
	[-1002, -109], // unsupported URL
	[-1003, -105], // cannot find host
	[-1004, -102], // cannot connect to host
	[-1005, -101], // network connection lost
	[-1006, -105], // DNS lookup failed
	[-1009, -106], // not connected to the internet
	[-1018, -106], // international roaming off
	[-1020, -106], // data not allowed
	[-1100, -6], // file does not exist
	[-1200, -107], // secure connection failed
	[-1201, -201], // certificate has a bad date
	[-1202, -202], // certificate untrusted
	[-1203, -202], // certificate has an unknown root
	[-1204, -201], // certificate not yet valid
])

/** WebKit dropped the load because what the address answered with is kept as a file: a download. */
const INTERRUPTED = 102
/** WebKit handed the load to its media player, which is showing it: no failure at all. */
const PLUGIN_HANDLED = 204

/**
 * The failure as the browser reports it: Chromium's code, and the words to show small under the error
 * page's own. A `code` without a `domain` is Chromium's already (`Failed` in `transport.ts`); without
 * either (a host that sends neither) it is a plain failure.
 */
export const netError = (
	message: string,
	domain: string | undefined,
	code: number | undefined,
): { readonly code: number; readonly message: string } => {
	// The page stays as it was while the player, or the download, takes what came.
	if (domain === "WebKitErrorDomain" && (code === PLUGIN_HANDLED || code === INTERRUPTED))
		return { code: ABORTED, message }
	if (domain === "NSURLErrorDomain" && code !== undefined)
		return { code: URL_ERRORS.get(code) ?? FAILED, message }
	if (domain === undefined && code !== undefined) return { code, message }
	return { code: FAILED, message }
}

/** `SecTrust`'s codes for what is wrong with a certificate, under Chromium's names for the same. */
const CERTIFICATE_ERRORS = new Map<number, string>([
	[-67818, "net::ERR_CERT_DATE_INVALID"], // expired
	[-67819, "net::ERR_CERT_DATE_INVALID"], // not valid yet
	[-67602, "net::ERR_CERT_COMMON_NAME_INVALID"], // for another host's name
	[-67820, "net::ERR_CERT_REVOKED"],
	[-67843, "net::ERR_CERT_AUTHORITY_INVALID"], // not trusted
	[-67612, "net::ERR_CERT_AUTHORITY_INVALID"], // its root is not valid
	[-25318, "net::ERR_CERT_AUTHORITY_INVALID"], // no chain to a root
])

/** What is wrong with a certificate WebKit would not trust, as the browser names it to the person. */
export const certificateError = (code: number | undefined): string =>
	(code === undefined ? undefined : CERTIFICATE_ERRORS.get(code)) ?? "net::ERR_CERT_INVALID"
