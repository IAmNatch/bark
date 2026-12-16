// Only the extension under test and a temporary fixture can appear in the catalog.
function installManagement(helpers) {
	"use strict"
	const { api, runtime, permissions, stats, define, constants, method, event } = helpers
	const management = {}
	if (!define(api, "management", management)) return
	constants(management, "ExtensionDisabledReason", "unknown permissions_increase")
	constants(management, "ExtensionInstallType", "admin development normal other sideload")
	constants(
		management,
		"ExtensionType",
		"extension hosted_app legacy_packaged_app login_screen_extension packaged_app theme",
	)
	constants(
		management,
		"LaunchType",
		"OPEN_AS_PINNED_TAB OPEN_AS_REGULAR_TAB OPEN_AS_WINDOW OPEN_FULL_SCREEN",
	)
	const manifest = runtime.getManifest()
	const options = manifest.options_ui?.page ?? manifest.options_page
	const current = {
		id: runtime.id,
		name: manifest.name,
		shortName: manifest.short_name ?? manifest.name,
		version: manifest.version,
		versionName: manifest.version_name ?? "",
		description: manifest.description ?? "",
		type: "extension",
		isApp: false,
		enabled: true,
		mayDisable: true,
		offlineEnabled: !!manifest.offline_enabled,
		installType: "development",
		homepageUrl: manifest.homepage_url ?? "",
		optionsUrl: options ? runtime.getURL(options) : "",
		permissions: [...permissions].sort(),
		hostPermissions: manifest.host_permissions ?? [],
	}
	if (manifest.icons)
		current.icons = Object.entries(manifest.icons)
			.filter(([size, path]) => Number(size) > 0 && typeof path === "string")
			.map(([size, path]) => ({
				size: Number(size),
				url: runtime.getURL(path),
			}))
	stats.selfReads = 0
	method(management, "getSelf", () => {
		stats.selfReads++
		return structuredClone(current)
	})
	if (!permissions.includes("management")) return
	Object.assign(stats, { management: true, catalogReads: 0, managementEvents: 0 })
	const records = new Map([[current.id, current]])
	method(management, "getAll", () => {
		stats.catalogReads++
		return structuredClone([...records.values()])
	})
	method(management, "get", (id) => {
		stats.catalogReads++
		if (!records.has(id)) throw new Error("No such extension in this profile")
		return structuredClone(records.get(id))
	})
	const installed = event(management, "onInstalled")
	const enabled = event(management, "onEnabled")
	const disabled = event(management, "onDisabled")
	const uninstalled = event(management, "onUninstalled")
	// Never install, disable or remove the real package. Only the probe drives changes.
	const id = (runtime.id === "a".repeat(32) ? "b" : "a").repeat(32)
	return (action) => {
		const other = records.get(id)
		function emit(name, dispatch, value) {
			if (management[name].hasListeners()) stats.managementEvents++
			dispatch(structuredClone(value))
			return true
		}
		if (action === "install" && !other) {
			const fixture = {
				id,
				name: "Bark lab fixture",
				shortName: "Fixture",
				version: "1",
				versionName: "",
				description: "",
				enabled: true,
				mayDisable: true,
				isApp: false,
				type: "extension",
				installType: "development",
				offlineEnabled: false,
				homepageUrl: "",
				optionsUrl: "",
				permissions: [],
				hostPermissions: [],
			}
			records.set(id, fixture)
			return emit("onInstalled", installed, fixture)
		}
		if (!other) return false
		if (action === "disable" && other.enabled) {
			other.enabled = false
			other.disabledReason = "unknown"
			return emit("onDisabled", disabled, other)
		}
		if (action === "enable" && !other.enabled) {
			other.enabled = true
			delete other.disabledReason
			return emit("onEnabled", enabled, other)
		}
		if (action === "uninstall") {
			records.delete(id)
			return emit("onUninstalled", uninstalled, id)
		}
		return false
	}
}
