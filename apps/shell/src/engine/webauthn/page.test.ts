import { runInNewContext } from "node:vm"
import { describe, expect, it } from "vitest"
import { installSecurityKeys } from "./page.ts"

const challenge = new Uint8Array([0, 1, 2])
const registration: PublicKeyCredentialCreationOptions = {
	challenge,
	rp: { name: "Example" },
	user: { id: challenge, name: "test", displayName: "Test" },
	pubKeyCredParams: [{ type: "public-key", alg: -7 }],
}

// Run the same self-contained source the engines inject, with a record of what reached the engine.
const page = (send: Parameters<ReturnType<typeof installSecurityKeys>>[0], top = true) => {
	const native: Array<CredentialRequestOptions | CredentialCreationOptions | undefined> = []
	const container: Pick<CredentialsContainer, "get" | "create"> = {
		get: async (options) => {
			native.push(options)
			return null
		},
		create: async (options) => {
			native.push(options)
			return null
		},
	}
	const window = {}
	runInNewContext(`(${installSecurityKeys.toString()})()(send)`, {
		window: Object.assign(window, { top: top ? window : {} }),
		isSecureContext: true,
		location: { protocol: "https:" },
		navigator: { credentials: container },
		PublicKeyCredential: class {},
		btoa,
		DOMException,
		setTimeout,
		clearTimeout,
		send,
	})
	return { container, native }
}

describe("WebAuthn dispatch", () => {
	it("keeps platform-only, autofill, unsupported and subframe requests in the engine", async () => {
		const unexpected = async () => {
			throw new Error("USB prompt opened")
		}
		const { container, native } = page(unexpected)
		await container.get({ publicKey: { challenge }, mediation: "conditional" })
		await container.get({
			publicKey: {
				challenge,
				allowCredentials: [{ type: "public-key", id: challenge, transports: ["internal"] }],
			},
		})
		await container.get({ publicKey: { challenge, extensions: { largeBlob: { read: true } } } })
		await container.create({
			publicKey: {
				...registration,
				authenticatorSelection: { authenticatorAttachment: "platform" },
			},
		})
		await container.get()
		expect(native).toHaveLength(5)
		const frame = page(unexpected, false)
		await frame.container.get({ publicKey: { challenge } })
		expect(frame.native).toHaveLength(1)
	})
	it("only hands back to the engine on an explicit provider choice", async () => {
		const options = { publicKey: { challenge } }
		const { container, native } = page(async () => '"native"')
		await container.get(options)
		expect(native[0]).toBe(options)
		const cancelled = page(async () => "null")
		await expect(cancelled.container.get(options)).rejects.toMatchObject({ name: "NotAllowedError" })
		expect(cancelled.native).toHaveLength(0)
	})
	it("forwards a running request's abort without retrying", async () => {
		const pending = Promise.withResolvers<string>()
		const controller = new AbortController()
		const { container, native } = page((request) => {
			if (request === "") pending.resolve("null")
			return pending.promise
		})
		const result = container.get({ publicKey: { challenge }, signal: controller.signal })
		controller.abort()
		await expect(result).rejects.toMatchObject({ name: "AbortError" })
		expect(native).toHaveLength(0)
	})
})
