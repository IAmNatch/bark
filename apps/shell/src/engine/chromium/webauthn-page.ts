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
	const abortOf = (signal: AbortSignal) =>
		signal.reason ?? new DOMException("The operation was aborted.", "AbortError")
	const refuse = (signal: AbortSignal | null | undefined) =>
		Promise.reject(
			signal?.aborted === true ? abortOf(signal) : new DOMException(message, "NotAllowedError"),
		)
	/** Settles only when the page aborts it, as an autofill request that finds no passkey. */
	const wait = (signal: AbortSignal | null | undefined) =>
		new Promise<never>((_, reject) => {
			if (!signal) return
			if (signal.aborted) return reject(abortOf(signal))
			signal.addEventListener("abort", () => reject(abortOf(signal)), { once: true })
		})

	// Wrap on CredentialsContainer.prototype when present, using Proxies so native names and source text stay
	// intact and prototype `.call(...)` invocations are covered too.
	const host = typeof CredentialsContainer === "undefined" ? credentials : CredentialsContainer.prototype
	host.get = new Proxy(host.get, {
		apply: (target, self: CredentialsContainer, args: [CredentialRequestOptions?]) => {
			const [options] = args
			if (!options?.publicKey) return target.apply(self, args)
			return options.mediation === "conditional" ? wait(options.signal) : refuse(options.signal)
		},
	})
	host.create = new Proxy(host.create, {
		apply: (target, self: CredentialsContainer, args: [CredentialCreationOptions?]) => {
			const [options] = args
			return options?.publicKey ? refuse(options.signal) : target.apply(self, args)
		},
	})

	const wrapStatic = <T>(name: string, original: (() => Promise<T>) | undefined, run: () => Promise<T>) => {
		const value = typeof original === "function" ? new Proxy(original, { apply: () => run() }) : run
		Object.defineProperty(PublicKeyCredential, name, { value, configurable: true, writable: true })
	}
	const none = () => Promise.resolve(false)
	wrapStatic(
		"isUserVerifyingPlatformAuthenticatorAvailable",
		PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable,
		none,
	)
	wrapStatic("isConditionalMediationAvailable", PublicKeyCredential.isConditionalMediationAvailable, none)
	if ("getClientCapabilities" in PublicKeyCredential) {
		const capabilities = Object.getOwnPropertyDescriptor(
			PublicKeyCredential,
			"getClientCapabilities",
		)?.value
		wrapStatic(
			"getClientCapabilities",
			typeof capabilities === "function" ? capabilities : undefined,
			() =>
				Promise.resolve({
					conditionalCreate: false,
					conditionalGet: false,
					hybridTransport: false,
					passkeyPlatformAuthenticator: false,
					userVerifyingPlatformAuthenticator: false,
				}),
		)
	}
}
