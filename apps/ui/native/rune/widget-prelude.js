// Bundled ahead of the same mod adapter in JavaScriptCore and QuickJS.
;(() => {
	class TextEncoder {
		encode(text = "") {
			return Uint8Array.from(unescape(encodeURIComponent(text.toWellFormed())), (c) => c.charCodeAt(0))
		}
	}
	class TextDecoder {
		decode(bytes = new Uint8Array()) {
			return decodeURIComponent(
				escape(Array.from(new Uint8Array(bytes), (n) => String.fromCharCode(n)).join("")),
			)
		}
	}
	let nextTimer = 0
	const timers = new Map()
	function setTimeout(fn, ms = 0, ...args) {
		const id = ++nextTimer
		timers.set(id, () => {
			timers.delete(id)
			fn(...args)
		})
		__schedule(id, ms)
		return id
	}
	function clearTimeout(id) {
		timers.delete(id)
	}
	function setInterval(fn, ms = 0, ...args) {
		const id = ++nextTimer
		timers.set(id, () => {
			fn(...args)
			if (timers.has(id)) __schedule(id, ms)
		})

		__schedule(id, ms)
		return id
	}
	const clearInterval = clearTimeout
	function __tick(id) {
		timers.get(id)?.()
	}
	function queueMicrotask(fn) {
		Promise.resolve().then(fn)
	}
	const performance = { now: () => Date.now() }
	const navigator = { platform: __platform }
	const console = { log() {}, warn() {}, info() {}, debug() {}, error() {} }

	Object.assign(globalThis, {
		TextEncoder,
		TextDecoder,
		setTimeout,
		clearTimeout,
		setInterval,
		clearInterval,
		__tick,
		queueMicrotask,
		performance,
		navigator,
		console,
	})
})()
