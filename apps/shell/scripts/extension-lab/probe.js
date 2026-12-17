// Run only in the package's own manifest document. Never read existing storage values,
// send external messages or inject into a URL other than this run's unique test page.
async function extensionProbe({ id, url, key, permissions }) {
	const api = globalThis.chrome ?? globalThis.browser
	if (api?.runtime?.id !== id) return { document: false }
	const result = { document: true }
	const attempt = async (probe) => {
		try {
			return await Promise.race([
				probe(),
				new Promise((resolve) => setTimeout(() => resolve(null), 1200)),
			])
		} catch {
			return false
		}
	}
	result.namespaces = permissions.filter((name) => typeof api[name] !== "undefined")
	result.grants = await attempt(async () => (await api.permissions.getAll()).permissions)
	if (permissions.includes("storage")) {
		result.storage = await attempt(async () => {
			const local = api.storage.local
			try {
				await local.set({ [key]: key })
				return (await local.get(key))[key] === key
			} finally {
				await local.remove(key)
			}
		})
	}
	let tab
	result.tab = await attempt(async () => {
		tab = (await api.tabs.query({})).find((t) => t.url === url)
		return !!tab
	})
	if (tab && permissions.includes("scripting")) {
		result.injection = await attempt(async () => {
			const answer = await api.scripting.executeScript({
				target: { tabId: tab.id },
				func: () => document.querySelector("meta[name=bark-lab]")?.content,
			})
			return answer[0]?.result === key
		})
	}
	return result
}
