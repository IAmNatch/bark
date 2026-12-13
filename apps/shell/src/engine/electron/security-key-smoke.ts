import { join } from "node:path"
import { session, WebContentsView } from "electron"
import { Channel } from "@bark/protocol/channels"

/** Exercise the real sandboxed preload and DOM APIs with an offline page and a synthetic key reply. */
export const checkSecurityKey = async () => {
	const isolated = session.fromPartition("security-key-smoke")
	isolated.protocol.handle(
		"https",
		() => new Response("<title>Key</title>", { headers: { "content-type": "text/html" } }),
	)
	const { webContents } = new WebContentsView({
		webPreferences: {
			session: isolated,
			sandbox: true,
			contextIsolation: true,
			preload: join(import.meta.dirname, "security-key-preload.cjs"),
		},
	})
	const origin = "https://signin.example.org"
	const requests: string[] = []
	webContents.ipc.handle(Channel.securityKey, ({ senderFrame }, request: string) => {
		if (senderFrame !== webContents.mainFrame || senderFrame.origin !== origin) return "null"
		requests.push(request)
		const common = { clientDataJSON: "AQID", authenticatorData: "BAUG" }
		return JSON.stringify({
			id: "-_8",
			extensions: {},
			response:
				requests.length === 1
					? { ...common, signature: "BwgJ", userHandle: null }
					: { ...common, attestationObject: "AQ", publicKeyAlgorithm: -7, transports: ["usb"] },
		})
	})
	try {
		await webContents.loadURL(origin)
		const result = await webContents.executeJavaScript(`(async () => {
			const challenge = new Uint8Array([0,1,2,3,4]).subarray(1,4)
			const asserted = await navigator.credentials.get({publicKey:{challenge, rpId:"example.org",
				allowCredentials:[{type:"public-key",id:new Uint8Array([251,255]),transports:["usb"]}], userVerification:"required"}})
			const created = await navigator.credentials.create({publicKey:{challenge, rp:{name:"Example"},
				user:{id:challenge,name:"me",displayName:"Me"},pubKeyCredParams:[{type:"public-key",alg:-7}]}})
			const controller = new AbortController()
			controller.abort()
			const error = await navigator.credentials.get({publicKey:{challenge},signal:controller.signal}).catch(e => e.name)
			return asserted instanceof PublicKeyCredential && asserted.response instanceof AuthenticatorAssertionResponse &&
				new Uint8Array(asserted.rawId)[0] === 251 && new Uint8Array(asserted.response.signature)[2] === 9 &&
				asserted.toJSON().response.signature === "BwgJ" && created.response instanceof AuthenticatorAttestationResponse &&
				created.response.getPublicKeyAlgorithm() === -7 && error === "AbortError"
		})()`)
		if (
			!result ||
			requests.length !== 2 ||
			!requests[0]?.includes('"challenge":"AQID"') ||
			!requests[0].includes('"verification":"required"') ||
			!requests[0].includes('"ids":["-_8"]') ||
			!requests[1]?.includes('"op":"create"')
		)
			throw new Error("Security key bridge failed")
		console.log("Security key smoke passed: sign-in, registration and abort")
	} finally {
		webContents.close()
		isolated.protocol.unhandle("https")
	}
}
