/**
 * Bark's own small extension in each profile that has extensions, which finds the id Chrome's extensions
 * know each of Bark's tabs by. A Bark page is a CEF browser outside Chrome's windows: extensions get an id
 * for it (`sender.tab.id`, `tabs.get`), but nothing lists it (`tabs.query`), and CEF does not say it.
 *
 * Its content script asks its service worker which tab it is in as each document starts, and answers a
 * page's main world when Bark asks there (`ASK`): the page fires `bark-tab-ask`, and the content script
 * answers with `bark-tab-id` at once, as events between the worlds are dispatched synchronously. A page
 * can answer for itself as well, and so misname its own tab to a popup; it can learn nothing by it.
 * A page Chrome keeps content scripts from (the Web Store's, `chrome://`), or one that loaded before the
 * extension did, has no id until it loads again.
 */
import { extensionIdOf } from "./crx.ts"

/** The public half of the key its id comes from; nothing is signed with the private half. */
const KEY =
	"MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsbZhUUwj7EOqkQ9Igixyt4oV4pT1W4ecPBcSEB+eqb494FmYjuRbebqbc8NUFCXL" +
	"kjJL4OBTqi5hx+Qnm2Ip7+a3oWmRrFVkDBn8L8h9HD3CYFZbGpgt0KmZhfeghHcK5h7jqxkk742X+VzgsY6UOKNZtx5m7DCDdBrpt9dEZ3Vm" +
	"mCvHz+P/7aLeH36V9wJkz60njpS8ZPSENxmMdJJcArtBjP2+ZeTbL/FKRVU7/FhBjyK35k/1rp0Siq6Nlw3ly1MEVS0qBfk20VSMqYaFhHV" +
	"meSal9ODoQKO56b/m14Pufy0nqmVElzQKG02ZhjrEIVmjpiV7JgcfhE25upj2ZwIDAQAB"

/** Its id, which the person's list of extensions leaves out. */
export const TAB_IDS_ID = extensionIdOf(Buffer.from(KEY, "base64"))

/** Its folder's name under its id's: a new version of its files is a new folder. */
export const TAB_IDS_VERSION = "1_0"

const worker = `chrome.runtime.onMessage.addListener((message, sender, reply) => {
	if (message === "bark-tab") reply(sender.tab?.id ?? -1)
})
`

const content = `let id
chrome.runtime.sendMessage("bark-tab", (answer) => {
	void chrome.runtime.lastError
	if (typeof answer === "number" && answer >= 0) id = answer
})
addEventListener("bark-tab-ask", () => {
	if (id !== undefined) dispatchEvent(new CustomEvent("bark-tab-id", { detail: id }))
})
`

/** Its files, by name. */
export const tabIdsFiles = {
	"manifest.json": JSON.stringify(
		{
			manifest_version: 3,
			name: "Bark tabs",
			description: "Tells Bark the id extensions know each of its tabs by.",
			version: "1",
			key: KEY,
			background: { service_worker: "worker.js" },
			content_scripts: [
				{ matches: ["<all_urls>"], js: ["content.js"], run_at: "document_start", all_frames: false },
			],
		},
		null,
		2,
	),
	"worker.js": worker,
	"content.js": content,
}

/** Run in a page's main world: the id of its tab, or `null` when its content script has none to give. */
export const ASK = `(() => {
	let id = null
	const take = (event) => {
		id = event.detail
	}
	addEventListener("bark-tab-id", take)
	dispatchEvent(new Event("bark-tab-ask"))
	removeEventListener("bark-tab-id", take)
	return id
})()`
