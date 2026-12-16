// Installed only in a temporary WebKit worker copy. Leave error propagation unchanged.
;(() => {
	const report = (kind, error) => {
		const message = [kind, String(error).slice(0, 240), String(error?.stack ?? "").slice(0, 400)]
		chrome.runtime.sendNativeMessage("bark.lab", message).catch(() => {})
	}
	self.addEventListener("error", (event) => report("error", event.error ?? event.message))
	self.addEventListener("unhandledrejection", (event) => report("rejection", event.reason))
	report("started", "")
})()
