// Virtual downloads in one worker. No network requests, disk writes or OS UI.
function installDownloads(helpers) {
	"use strict"
	const { api, runtime, permissions, stats, define, constants, method, event } = helpers
	const downloads = {}
	if (!permissions.includes("downloads") || !define(api, "downloads", downloads)) return
	constants(
		downloads,
		"DangerType",
		"accepted accountCompromise allowlistedByPolicy asyncLocalPasswordScanning asyncScanning blockedScanFailed blockedTooLarge content deepScannedFailed deepScannedOpenedDangerous deepScannedSafe file forceSaveToGdrive forceSaveToOnedrive host passwordProtected promptForLocalPasswordScanning promptForScanning safe sensitiveContentBlock sensitiveContentWarning uncommon unwanted url",
	)
	constants(downloads, "FilenameConflictAction", "overwrite prompt uniquify")
	constants(downloads, "HttpMethod", "GET POST")
	constants(
		downloads,
		"InterruptReason",
		"CRASH FILE_ACCESS_DENIED FILE_BLOCKED FILE_FAILED FILE_HASH_MISMATCH FILE_NAME_TOO_LONG FILE_NO_SPACE FILE_SAME_AS_SOURCE FILE_SECURITY_CHECK_FAILED FILE_TOO_LARGE FILE_TOO_SHORT FILE_TRANSIENT_ERROR FILE_VIRUS_INFECTED NETWORK_DISCONNECTED NETWORK_FAILED NETWORK_INVALID_REQUEST NETWORK_SERVER_DOWN NETWORK_TIMEOUT SERVER_BAD_CONTENT SERVER_CERT_PROBLEM SERVER_CONTENT_LENGTH_MISMATCH SERVER_CROSS_ORIGIN_REDIRECT SERVER_FAILED SERVER_FORBIDDEN SERVER_NO_RANGE SERVER_UNAUTHORIZED SERVER_UNREACHABLE USER_CANCELED USER_SHUTDOWN",
	)
	constants(downloads, "State", "complete interrupted in_progress")
	Object.assign(stats, {
		downloads: true,
		downloadSearches: 0,
		downloadCalls: 0,
		downloadEvents: 0,
		filenameEvents: 0,
	})
	const items = new Map()
	let next = 1
	const created = event(downloads, "onCreated")
	const changed = event(downloads, "onChanged")
	const erased = event(downloads, "onErased")
	const listeners = new Set()
	event(downloads, "onDeterminingFilename", listeners)
	function emit(name, dispatch, payload) {
		if (downloads[name].hasListeners()) stats.downloadEvents++
		dispatch(structuredClone(payload))
	}
	function change(item, patch) {
		const delta = { id: item.id }
		for (const [field, current] of Object.entries(patch)) {
			if (current === item[field]) continue
			delta[field] = item[field] === undefined ? { current } : { previous: item[field], current }
			item[field] = current
		}
		if (Object.keys(delta).length > 1) emit("onChanged", changed, delta)
	}
	function valid(path) {
		return (
			typeof path === "string" &&
			!/[:\\\0]/.test(path) &&
			path.split("/").every((p) => p && p !== "." && p !== "..")
		)
	}
	function determine(item, listener) {
		return new Promise((resolve) => {
			let done = false
			const suggest = (choice) => {
				if (done) return
				done = true
				clearTimeout(timer)
				resolve(valid(choice?.filename) ? choice.filename : undefined)
			}
			// A stalled listener cannot keep the probe or the download alive indefinitely.
			const timer = setTimeout(suggest, 150)
			try {
				if (listener(structuredClone(item), suggest) !== true) suggest()
			} catch (error) {
				suggest()
				self.reportError(error)
			}
		})
	}
	function finish(item) {
		if (item.state !== "in_progress" || item.paused || !item.filename || !items.has(item.id)) return
		item.bytesReceived = item.totalBytes
		change(item, { state: "complete", endTime: new Date().toISOString(), exists: true })
	}
	async function start(item, filename) {
		if (!items.has(item.id) || item.state !== "in_progress") return
		emit("onCreated", created, item)
		const pending = [...listeners]
		if (pending.length) stats.filenameEvents++
		const choices = await Promise.all(pending.map((fn) => determine(item, fn)))
		if (item.state !== "in_progress" || !items.has(item.id)) return
		change(item, { filename: "/virtual/Downloads/" + (choices.filter(Boolean).at(-1) ?? filename) })
		finish(item)
	}
	function make(url, bytes, fixture) {
		if (items.size >= 100) throw new Error("Virtual download history is full")
		const item = {
			id: next++,
			url,
			finalUrl: url,
			filename: "",
			incognito: false,
			startTime: new Date().toISOString(),
			mime: "text/plain",
			referrer: "",
			state: "in_progress",
			paused: false,
			canResume: false,
			danger: "safe",
			bytesReceived: 0,
			totalBytes: bytes,
			fileSize: bytes,
			exists: false,
		}
		if (!fixture)
			Object.assign(item, { byExtensionId: runtime.id, byExtensionName: runtime.getManifest().name })
		items.set(item.id, item)
		return item
	}
	method(downloads, "download", (options) => {
		stats.downloadCalls++
		const { url, filename = "download.txt" } = options
		if (
			typeof url !== "string" ||
			url.length > 65536 ||
			!/^data:text\/plain(;charset=utf-8)?,/i.test(url) ||
			options.saveAs ||
			!valid(filename)
		)
			throw new Error("Only small text data URLs with relative filenames are supported in the lab")
		const bytes = new TextEncoder().encode(decodeURIComponent(url.slice(url.indexOf(",") + 1))).length
		const item = make(url, bytes, false)
		setTimeout(() => start(item, filename), 0)
		return item.id
	})
	function matches({ limit = 1000, query = [], orderBy = [], ...fields }) {
		if (!Number.isInteger(limit) || limit < 0 || !Array.isArray(query) || !Array.isArray(orderBy))
			throw new Error("Invalid download query")
		const rows = [...items.values()].filter(
			(item) =>
				Object.entries(fields).every(([key, v]) => Object.hasOwn(item, key) && item[key] === v) &&
				query.every((term) => {
					const text = (item.filename + " " + item.url).toLowerCase()
					return term.startsWith("-")
						? !text.includes(term.slice(1).toLowerCase())
						: text.includes(term.toLowerCase())
				}),
		)
		for (const key of [...orderBy].reverse()) {
			const desc = key.startsWith("-")
			const field = desc ? key.slice(1) : key
			rows.sort((a, b) => (desc ? -1 : 1) * (a[field] > b[field] ? 1 : a[field] < b[field] ? -1 : 0))
		}
		return rows.slice(0, limit || rows.length)
	}
	method(downloads, "search", (query) => {
		stats.downloadSearches++
		return structuredClone(matches(query))
	})
	function erase(item) {
		if (items.delete(item.id)) emit("onErased", erased, item.id)
		return item.id
	}
	method(downloads, "erase", (query) => matches(query).map(erase))
	function active(id) {
		const item = items.get(id)
		if (item?.state !== "in_progress") throw new Error("No active download")
		return item
	}
	method(downloads, "pause", (id) => change(active(id), { paused: true, canResume: true }))
	method(downloads, "resume", (id) => {
		const item = active(id)
		if (!item.paused) throw new Error("Download is not paused")
		change(item, { paused: false, canResume: false })
		finish(item)
	})
	method(downloads, "cancel", (id) => {
		const item = items.get(id)
		if (item?.state === "in_progress")
			change(item, { state: "interrupted", error: "USER_CANCELED", paused: false, canResume: false })
	})
	method(downloads, "removeFile", (id) => {
		const item = items.get(id)
		if (!item?.exists) throw new Error("No completed virtual file")
		change(item, { exists: false })
	})
	return async () => {
		if (items.size >= 100) return false
		const item = make("https://fixture.invalid/lab.txt", 4, true)
		await start(item, "lab.txt")
		await new Promise((resolve) => setTimeout(resolve, 25))
		stats.fixtureState = item.state
		erase(item)
		return true
	}
}
