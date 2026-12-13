type Send = (request: string) => Promise<string>

interface Reply {
	id: string
	extensions: AuthenticationExtensionsClientOutputs
	response: {
		clientDataJSON: string
		authenticatorData: string
		userHandle?: string | null
		signature?: string
		attestationObject?: string
		publicKey?: string | null
		publicKeyAlgorithm?: number
		transports?: string[]
	}
}

/** Both engines install this function by source at document start. Keep it self-contained. */
export const installSecurityKeys = () => (send: Send) => {
	if (
		window !== window.top ||
		!isSecureContext ||
		location.protocol !== "https:" ||
		!navigator.credentials ||
		typeof PublicKeyCredential === "undefined"
	)
		return
	const encode = (value: BufferSource) => {
		const bytes = ArrayBuffer.isView(value)
			? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
			: new Uint8Array(value)
		let binary = ""
		for (const byte of bytes) binary += String.fromCharCode(byte)
		return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
	}
	const decode = (value: string) =>
		Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0)).buffer

	const credential = ({ id, extensions, response }: Reply): PublicKeyCredential => {
		const common = { clientDataJSON: decode(response.clientDataJSON) }
		const data =
			response.attestationObject !== undefined
				? Object.setPrototypeOf(
						{
							...common,
							attestationObject: decode(response.attestationObject),
							getAuthenticatorData: () => decode(response.authenticatorData),
							getPublicKey: () => (response.publicKey ? decode(response.publicKey) : null),
							getPublicKeyAlgorithm: () => response.publicKeyAlgorithm,
							getTransports: () => response.transports,
						},
						AuthenticatorAttestationResponse.prototype,
					)
				: Object.setPrototypeOf(
						{
							...common,
							authenticatorData: decode(response.authenticatorData),
							signature: decode(response.signature ?? ""),
							userHandle: response.userHandle ? decode(response.userHandle) : null,
						},
						AuthenticatorAssertionResponse.prototype,
					)
		const fields = { id, type: "public-key", authenticatorAttachment: "cross-platform" }
		return Object.setPrototypeOf(
			{
				...fields,
				rawId: decode(id),
				response: data,
				getClientExtensionResults: () => extensions,
				toJSON: () => ({ ...fields, rawId: id, response, clientExtensionResults: extensions }),
			},
			PublicKeyCredential.prototype,
		)
	}

	const container = navigator.credentials
	const get = container.get.bind(container)
	const create = container.create.bind(container)
	let pending = false
	const perform = async (
		request: string,
		signal: AbortSignal | undefined,
		timeout: number | undefined,
		native: () => Promise<Credential | null>,
	) => {
		signal?.throwIfAborted()
		if (pending) throw new DOMException("A request is already in progress.", "NotAllowedError")
		pending = true
		const cancel = () => {
			void send("").catch(() => {})
		}
		signal?.addEventListener("abort", cancel, { once: true })
		const timer = timeout && timeout > 0 ? setTimeout(cancel, Math.min(timeout, 120000)) : undefined
		try {
			const raw = await send(request)
			signal?.throwIfAborted()
			if (raw === '"native"') return native()
			if (raw === '"excluded"')
				throw new DOMException("This key is already registered.", "InvalidStateError")
			if (!raw || raw === "null")
				throw new DOMException("Security key request cancelled.", "NotAllowedError")
			// The native helper produces the credential JSON. This runs in the unprivileged page.
			return credential(JSON.parse(raw))
		} finally {
			clearTimeout(timer)
			signal?.removeEventListener("abort", cancel)
			pending = false
		}
	}
	const supported = (extensions: AuthenticationExtensionsClientInputs | undefined) =>
		Object.keys(extensions ?? {}).every((key) => ["appid", "credProps", "uvm"].includes(key))
	container.get = async (options) => {
		const key = options?.publicKey
		const native = () => get(options)
		if (
			!key ||
			options.mediation === "conditional" ||
			options.mediation === "silent" ||
			!supported(key.extensions)
		)
			return native()
		const list = key.allowCredentials ?? []
		const usb = list.filter((item) => !item.transports?.length || item.transports.includes("usb"))
		if (list.length && !usb.length) return native()
		return perform(
			JSON.stringify({
				op: "get",
				rpId: key.rpId,
				challenge: encode(key.challenge),
				ids: usb.map((item) => encode(item.id)),
				verification: key.userVerification ?? "preferred",
				appid: key.extensions?.appid || undefined,
				other:
					!list.length ||
					list.some((item) => !item.transports?.length || item.transports.some((t) => t !== "usb")),
			}),
			options.signal,
			key.timeout,
			native,
		)
	}
	container.create = async (options) => {
		const key = options?.publicKey
		const native = () => create(options)
		const selection = key?.authenticatorSelection
		if (
			!key ||
			("mediation" in options && options.mediation === "conditional") ||
			selection?.authenticatorAttachment === "platform" ||
			!supported(key.extensions)
		)
			return native()
		return perform(
			JSON.stringify({
				op: "create",
				rpId: key.rp.id,
				challenge: encode(key.challenge),
				ids: (key.excludeCredentials ?? []).map((item) => encode(item.id)),
				user: encode(key.user.id),
				name: key.user.name,
				display: key.user.displayName,
				algorithms: key.pubKeyCredParams.map((item) => item.alg),
				resident:
					selection?.residentKey ?? (selection?.requireResidentKey ? "required" : "discouraged"),
				verification: selection?.userVerification ?? "preferred",
				properties: key.extensions?.credProps ?? false,
				other: selection?.authenticatorAttachment !== "cross-platform",
			}),
			options.signal,
			key.timeout,
			native,
		)
	}
}
