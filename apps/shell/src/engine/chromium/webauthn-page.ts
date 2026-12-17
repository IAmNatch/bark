/**
 * WebAuthn in a Chromium page, which Bark's build of CEF cannot ask the person about. Chrome asks about every
 * passkey and security key request in its own dialog (`AuthenticatorRequestDialogView`), a web-modal dialog
 * of the tab's window, and a Bark window has no web-modal dialog host (`GetWebContentsModalDialogHost` is
 * null in `chromium/patches/cef-bark-tabs.patch`), so the dialog cannot show. Chrome checks for a host
 * (`CreateWebModalDialogViews`), so a sign-in such as Google's "Complete sign-in using your passkey" stops
 * Chromium, every Chromium tab with it, a moment after Chrome starts looking for a phone over Bluetooth; where
 * a page has no dialog manager at all, the request waits for its timeout instead.
 *
 * So the page is told the truth before it asks: there is no platform authenticator, no passkey autofill and
 * no phone to scan a code with. A request that would need the dialog fails at once with `NotAllowedError`,
 * as a dismissed dialog fails, and the site offers its other ways to sign in. An autofill (conditional)
 * request finds nothing and waits until the page aborts it, as one with no passkeys does. Other credentials
 * (passwords, federated sign-in, one-time codes) are Chromium's, as before.
 *
 * Remove this when Bark's CEF gives Chrome's dialogs a host (`docs/engines.md`).
 */

/** Chromium's media script runs this function by source at document start, in every frame. Keep it self-contained. */
export const installWebAuthn = () => () => {
	const credentials = typeof navigator === "undefined" ? undefined : navigator.credentials
	if (!credentials || typeof PublicKeyCredential === "undefined") return
	const message = "Bark cannot show the passkey dialog for this page."
	const refuse = (signal: AbortSignal | null | undefined) =>
		Promise.reject(
			signal?.aborted === true ? signal.reason : new DOMException(message, "NotAllowedError"),
		)
	/** Settles only when the page aborts it, as an autofill request that finds no passkey. */
	const wait = (signal: AbortSignal | null | undefined) =>
		new Promise<never>((_, reject) => {
			if (!signal) return
			if (signal.aborted) return reject(signal.reason)
			signal.addEventListener("abort", () => reject(signal.reason), { once: true })
		})

	const get = credentials.get.bind(credentials)
	const create = credentials.create.bind(credentials)
	credentials.get = (options) => {
		if (!options?.publicKey) return get(options)
		return options.mediation === "conditional" ? wait(options.signal) : refuse(options.signal)
	}
	credentials.create = (options) => (options?.publicKey ? refuse(options.signal) : create(options))

	const none = () => Promise.resolve(false)
	const unavailable = {
		isUserVerifyingPlatformAuthenticatorAvailable: none,
		isConditionalMediationAvailable: none,
		...("getClientCapabilities" in PublicKeyCredential && {
			getClientCapabilities: () =>
				Promise.resolve({
					conditionalCreate: false,
					conditionalGet: false,
					hybridTransport: false,
					passkeyPlatformAuthenticator: false,
					userVerifyingPlatformAuthenticator: false,
				}),
		}),
	}
	for (const [name, value] of Object.entries(unavailable))
		Object.defineProperty(PublicKeyCredential, name, { value, configurable: true, writable: true })
}
