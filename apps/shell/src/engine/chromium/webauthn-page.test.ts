import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { installWebAuthn } from "./webauthn-page.ts"

const challenge = new Uint8Array([0, 1, 2])

/** Google's "Complete sign-in using your passkey": a passkey kept on this Mac or on a phone. */
const signIn: CredentialRequestOptions = {
	publicKey: {
		challenge,
		rpId: "google.com",
		allowCredentials: [{ type: "public-key", id: challenge, transports: ["internal", "hybrid"] }],
		userVerification: "required",
	},
}

const registration: CredentialCreationOptions = {
	publicKey: {
		challenge,
		rp: { name: "Example" },
		user: { id: challenge, name: "test", displayName: "Test" },
		pubKeyCredParams: [{ type: "public-key", alg: -7 }],
	},
}

/** Runs the same self-contained source Chromium injects, with a record of what reached Chromium. */
const page = (capabilities = true) => {
	const native: Array<string> = []
	const credentials: Pick<CredentialsContainer, "get" | "create"> = {
		get: async () => {
			native.push("get")
			return null
		},
		create: async () => {
			native.push("create")
			return null
		},
	}
	/** What Chromium says it can do, as `getClientCapabilities` answers. */
	type Capabilities = Readonly<Record<string, boolean>>
	class PublicKeyCredential {
		declare static getClientCapabilities?: () => Promise<Capabilities>
		static isUserVerifyingPlatformAuthenticatorAvailable = async () => {
			native.push("platform")
			return true
		}
		static isConditionalMediationAvailable = async () => {
			native.push("conditional")
			return true
		}
	}
	if (capabilities)
		PublicKeyCredential.getClientCapabilities = async () => {
			native.push("capabilities")
			return { hybridTransport: true }
		}
	runInNewContext(`(${installWebAuthn.toString()})()()`, {
		navigator: { credentials },
		PublicKeyCredential,
		DOMException,
		Promise,
	})
	return { credentials, PublicKeyCredential, native }
}

/** Whether a promise is still pending once everything already queued has run. */
const pending = async (promise: Promise<unknown>) => {
	const marker = Symbol("pending")
	const settled = await Promise.race([
		promise.then(
			() => "resolved",
			() => "rejected",
		),
		new Promise((resolve) => setTimeout(() => resolve(marker), 10)),
	])
	return settled === marker
}

describe("Chromium WebAuthn without a dialog", () => {
	// promise: crash-chromium-passkey-dialog
	it("refuses a passkey sign-in at once instead of asking for a dialog that cannot show", async () => {
		const { credentials, native } = page()
		const error = await credentials.get(signIn).then(
			() => undefined,
			(failure: unknown) => failure,
		)
		expect(error).toBeInstanceOf(DOMException)
		expect(error).toMatchObject({ name: "NotAllowedError" })
		expect(native).toEqual([])
	})

	it("refuses a passkey registration at once", async () => {
		const { credentials, native } = page()
		await expect(credentials.create(registration)).rejects.toMatchObject({ name: "NotAllowedError" })
		expect(native).toEqual([])
	})

	it("rejects with the page's own reason when it aborted first", async () => {
		const { credentials } = page()
		const controller = new AbortController()
		controller.abort(new DOMException("Gone", "AbortError"))
		await expect(credentials.get({ ...signIn, signal: controller.signal })).rejects.toMatchObject({
			name: "AbortError",
		})
		await expect(
			credentials.create({ ...registration, signal: controller.signal }),
		).rejects.toMatchObject({ name: "AbortError" })
	})

	it("lets an autofill request wait until the page aborts it", async () => {
		const { credentials, native } = page()
		const controller = new AbortController()
		const autofill = credentials.get({ ...signIn, mediation: "conditional", signal: controller.signal })
		expect(await pending(autofill)).toBe(true)
		controller.abort(new DOMException("Typed a password", "AbortError"))
		await expect(autofill).rejects.toMatchObject({ name: "AbortError" })
		expect(native).toEqual([])
	})

	it("leaves passwords and other credentials to Chromium", async () => {
		const { credentials, native } = page()
		await credentials.get({ password: true } as CredentialRequestOptions)
		await credentials.create({ password: { id: "a", password: "b" } } as CredentialCreationOptions)
		expect(native).toEqual(["get", "create"])
	})

	it("says there is no platform authenticator, autofill or phone, without asking Chromium", async () => {
		const { PublicKeyCredential, native } = page()
		expect(await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()).toBe(false)
		expect(await PublicKeyCredential.isConditionalMediationAvailable()).toBe(false)
		expect(await PublicKeyCredential.getClientCapabilities?.()).toEqual({
			conditionalCreate: false,
			conditionalGet: false,
			hybridTransport: false,
			passkeyPlatformAuthenticator: false,
			userVerifyingPlatformAuthenticator: false,
		})
		expect(native).toEqual([])
	})

	it("adds no capabilities query where Chromium has none", () => {
		const { PublicKeyCredential } = page(false)
		expect("getClientCapabilities" in PublicKeyCredential).toBe(false)
	})

	it("wraps CredentialsContainer.prototype with Proxies when present", async () => {
		const native: Array<string> = []
		class CredentialsContainer {
			async get(_options?: CredentialRequestOptions) {
				native.push("get")
				return null
			}
			async create(_options?: CredentialCreationOptions) {
				native.push("create")
				return null
			}
		}
		class PublicKeyCredential {
			static async isUserVerifyingPlatformAuthenticatorAvailable() {
				native.push("platform")
				return true
			}
			static async isConditionalMediationAvailable() {
				native.push("conditional")
				return true
			}
		}
		const credentials = new CredentialsContainer()
		runInNewContext(`(${installWebAuthn.toString()})()()`, {
			navigator: { credentials },
			CredentialsContainer,
			PublicKeyCredential,
			DOMException,
			Promise,
			Proxy,
		})
		expect(CredentialsContainer.prototype.get.name).toBe("get")
		expect(PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable.name).toBe(
			"isUserVerifyingPlatformAuthenticatorAvailable",
		)
		await expect(CredentialsContainer.prototype.get.call(credentials, signIn)).rejects.toMatchObject({
			name: "NotAllowedError",
		})
		expect(native).toEqual([])
	})
})
