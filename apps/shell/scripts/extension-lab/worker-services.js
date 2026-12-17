// The lab has no signed-in accounts, connected devices or privileged system services.
// Keep the original API if WebKit implements it, even when it is only partially present.
function installServices(helpers) {
	"use strict"
	const { api, runtime, permissions, stats, define, constants, method, event } = helpers
	const namespace = (name) => {
		const value = {}
		return permissions.includes(name) && define(api, name, value) ? value : undefined
	}
	function unsupported(target, names) {
		for (const name of names)
			method(target, name, () => {
				throw new Error(name + " is unavailable in this isolated profile")
			})
	}

	// Companion daemons are outside the disposable profile. A loopback socket
	// can stall WebKit's startup callback under the probe's network sandbox.
	// Report a failed connection without contacting the user's local services.
	const NativeSocket = globalThis.WebSocket
	if (NativeSocket) {
		stats.localSockets = 0
		class Unreachable extends EventTarget {
			readyState = NativeSocket.CONNECTING
			bufferedAmount = 0
			extensions = ""
			protocol = ""
			binaryType = "blob"
			constructor(url) {
				super()
				this.url = url.href
				setTimeout(() => this.finish(), 0)
			}
			finish() {
				if (this.readyState === NativeSocket.CLOSED) return
				this.readyState = NativeSocket.CLOSED
				for (const event of [
					new Event("error"),
					new CloseEvent("close", { code: 1006, wasClean: false }),
				]) {
					this.dispatchEvent(event)
					try {
						this["on" + event.type]?.(event)
					} catch (error) {
						self.reportError(error)
					}
				}
			}
			send() {
				if (this.readyState === NativeSocket.CONNECTING)
					throw new DOMException("Socket is connecting", "InvalidStateError")
			}
			close() {
				if (this.readyState === NativeSocket.CONNECTING) this.readyState = NativeSocket.CLOSING
			}
		}
		for (const key of ["CONNECTING", "OPEN", "CLOSING", "CLOSED"])
			define(Unreachable.prototype, key, NativeSocket[key])
		globalThis.WebSocket = new Proxy(NativeSocket, {
			construct(target, args, constructor) {
				const url = new URL(args[0], self.location.href)
				const host = url.hostname.replace(/\.$/, "")
				if (
					["ws:", "wss:"].includes(url.protocol) &&
					(host === "localhost" ||
						host.endsWith(".localhost") ||
						host === "[::1]" ||
						/^127\./.test(host))
				) {
					stats.localSockets++
					return new Unreachable(url)
				}
				return Reflect.construct(target, args, constructor)
			},
		})
	}

	// Copying WebKit's native object with {...chrome.alarms} loses its inherited event
	// and methods. Keep the receiver and the actual native alarm scheduler.
	const alarms = permissions.includes("alarms") && api.alarms
	if (alarms?.onAlarm && !{ ...alarms }.onAlarm) {
		// WebKit's generated getters ignore attempts to shadow them on the wrapper.
		// Forward every other namespace and method to the original native object.
		const copy = { onAlarm: alarms.onAlarm }
		for (const key of ["create", "get", "getAll", "clear", "clearAll"]) {
			if (typeof alarms[key] === "function") copy[key] = alarms[key].bind(alarms)
		}
		const facade = new Proxy(api, {
			get(target, key) {
				return key === "alarms" ? copy : target[key]
			},
		})
		// WebKit uses the original global browser object to dispatch native events.
		// Replacing both aliases allows scheduling an alarm but loses delivery.
		Reflect.defineProperty(globalThis, "chrome", { value: facade, configurable: true, writable: true })
		stats.alarmCopy = { ...globalThis.chrome.alarms }.onAlarm === alarms.onAlarm
	}

	const identity = namespace("identity")
	if (identity) {
		stats.identityReads = 0
		stats.redirects = 0
		constants(identity, "AccountStatus", "ANY SYNC")
		identity.getRedirectURL = (path = "") => {
			if (typeof path !== "string") throw new TypeError("Invalid redirect path")
			stats.redirects++
			return "https://" + runtime.id + ".chromiumapp.org/" + path.replace(/^\//, "")
		}
		method(identity, "getProfileUserInfo", () => {
			stats.identityReads++
			return { id: "", email: "" }
		})
		method(identity, "getAccounts", () => {
			stats.identityReads++
			return []
		})
		method(identity, "clearAllCachedAuthTokens", () => {})
		method(identity, "removeCachedAuthToken", () => {})
		unsupported(identity, ["getAuthToken", "launchWebAuthFlow"])
		event(identity, "onSignInChanged")
	}

	const privacy = namespace("privacy")
	if (privacy) {
		stats.privacyReads = 0
		constants(
			privacy,
			"IPHandlingPolicy",
			"default default_public_and_private_interfaces default_public_interface_only disable_non_proxied_udp",
		)
		constants(privacy, "AutofillBlockedType", "all contact_info identity_docs payments travel")
		// Isolated settings, never read or write the desktop browser's preferences.
		const group = (values) =>
			Object.fromEntries(
				Object.entries(values).map(([name, value]) => {
					const setting = {}
					method(setting, "get", () => {
						stats.privacyReads++
						return { value: structuredClone(value), levelOfControl: "not_controllable" }
					})
					unsupported(setting, ["set", "clear"])
					event(setting, "onChange")
					return [name, setting]
				}),
			)
		privacy.network = group({ webRTCIPHandlingPolicy: "default", networkPredictionEnabled: false })
		privacy.services = group({
			translationServiceEnabled: false,
			spellingServiceEnabled: false,
			searchSuggestEnabled: false,
			safeBrowsingExtendedReportingEnabled: false,
			safeBrowsingEnabled: false,
			passwordSavingEnabled: false,
			autofillEnabled: false,
			autofillCreditCardEnabled: false,
			autofillAddressEnabled: false,
			alternateErrorPagesEnabled: false,
		})
		privacy.websites = group({
			topicsEnabled: false,
			thirdPartyCookiesAllowed: false,
			referrersEnabled: true,
			hyperlinkAuditingEnabled: false,
			fledgeEnabled: false,
			doNotTrackEnabled: false,
			adMeasurementEnabled: false,
		})
	}

	const groups = namespace("tabGroups")
	if (groups) {
		stats.groupQueries = 0
		groups.TAB_GROUP_ID_NONE = -1
		constants(groups, "Color", "blue cyan green grey orange pink purple red yellow")
		method(groups, "query", () => {
			stats.groupQueries++
			return []
		})
		unsupported(groups, ["get", "move", "update"])
		for (const name of ["onCreated", "onMoved", "onRemoved", "onUpdated"]) event(groups, name)
	}

	// Registration is separate from delivery. Only the test fixtures below can
	// emit these events. No network, script injection, printing or debug session.
	const provider = namespace("printerProvider")
	const messaging = namespace("gcm")
	const debugging = namespace("debugger")
	const sources = new Map()
	function register(target, name) {
		const emit = event(target, name)
		if (emit) sources.set(name, { emit, subscription: target[name] })
	}
	if (provider) {
		constants(provider, "PrintError", "FAILED INVALID_DATA INVALID_TICKET OK")
		for (const name of [
			"onGetPrintersRequested",
			"onGetCapabilityRequested",
			"onPrintRequested",
			"onGetUsbPrinterInfoRequested",
		])
			register(provider, name)
	}
	if (messaging) {
		messaging.MAX_MESSAGE_SIZE = 4096
		unsupported(messaging, ["register", "send", "unregister"])
		for (const name of ["onMessage", "onMessagesDeleted", "onSendError"]) register(messaging, name)
	}
	if (debugging) {
		constants(debugging, "DetachReason", "canceled_by_user target_closed")
		constants(debugging, "TargetInfoType", "background_page other page worker")
		method(debugging, "getTargets", () => [])
		unsupported(debugging, ["attach", "detach", "sendCommand"])
		register(debugging, "onDetach")
		register(debugging, "onEvent")
	}
	if (permissions.includes("userScripts")) {
		register(runtime, "onUserScriptMessage")
		register(runtime, "onUserScriptConnect")
	}
	event(runtime, "onSuspendCanceled")
	if (!sources.size) return
	stats.serviceEvents = 0
	return () => {
		for (const [name, { emit, subscription }] of sources) {
			if (!subscription.hasListeners()) continue
			if (name === "onGetPrintersRequested") emit(() => {})
			else if (name === "onMessagesDeleted") emit()
			else if (name === "onDetach") emit({ tabId: -1 }, "target_closed")
			else if (name === "onUserScriptMessage")
				emit({ type: "bark-lab-probe" }, { id: runtime.id }, () => {})
			else continue
			stats.serviceEvents++
		}
		return true
	}
}
