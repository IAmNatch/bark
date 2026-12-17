/**
 * Bark's own small extension in each profile that has extensions, which finds the id Chrome's extensions
 * know each of Bark's tabs by. A Bark page is a CEF browser outside Chrome's windows: extensions get an id
 * for it (`sender.tab.id`, `tabs.get`), but nothing lists it (`tabs.query`), and CEF does not say it.
 *
 * The id is never taken from the page, whose main world could say anything. Bark gives each page a fresh
 * random token as a popup opens (`ask`, fired as `bark-tab-ask` in its main world); the extension's content
 * script hands the token to its service worker, and Chrome tells the worker which tab sent it
 * (`sender.tab.id`), which no page can forge. The popup then asks the worker which tab each token came
 * from (`RESOLVE`). A page can keep its token back, and have no id, or hand it to another page of its own,
 * which it could name itself as anyway; it cannot take another site's tab's id, as it never sees that
 * tab's token. A token two tabs sent names neither. A page Chrome keeps content scripts from (the Web
 * Store's, `chrome://`), or one that loaded before the extension did, has no id until it loads again.
 */
import { randomBytes } from "node:crypto"
import { extensionIdOf } from "../../content/crx.ts"

/** The public half of the key its id comes from; nothing is signed with the private half. */
const KEY =
	"MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsbZhUUwj7EOqkQ9Igixyt4oV4pT1W4ecPBcSEB+eqb494FmYjuRbebqbc8NUFCXL" +
	"kjJL4OBTqi5hx+Qnm2Ip7+a3oWmRrFVkDBn8L8h9HD3CYFZbGpgt0KmZhfeghHcK5h7jqxkk742X+VzgsY6UOKNZtx5m7DCDdBrpt9dEZ3Vm" +
	"mCvHz+P/7aLeH36V9wJkz60njpS8ZPSENxmMdJJcArtBjP2+ZeTbL/FKRVU7/FhBjyK35k/1rp0Siq6Nlw3ly1MEVS0qBfk20VSMqYaFhHV" +
	"meSal9ODoQKO56b/m14Pufy0nqmVElzQKG02ZhjrEIVmjpiV7JgcfhE25upj2ZwIDAQAB"

/** Its id, which the person's list of extensions leaves out. */
export const TAB_IDS_ID = extensionIdOf(Buffer.from(KEY, "base64"))

/** Its folder's name under its id's: a new version of its files is a new folder. */
export const TAB_IDS_VERSION = "2_0"

/** A token, as the content script and the worker accept one. */
const TOKEN = "/^[0-9a-f]{32}$/"

/**
 * The worker: the tab each token came from, kept a minute, and the answer to which tab sent each of a list,
 * waiting up to a second for any not yet heard (the content script sends as the popup opens). Any extension
 * may ask (`onMessageExternal`): a token tells nothing to one that does not hold it.
 */
const worker = `const tabs = new Map()
const waiting = new Set()
const AMBIGUOUS = -1
chrome.runtime.onMessage.addListener((message, sender) => {
	const tab = sender.tab?.id
	if (message?.bark !== "tab" || !${TOKEN}.test(message.token) || sender.frameId !== 0) return
	if (typeof tab !== "number" || tab < 0) return
	const known = tabs.get(message.token)
	tabs.set(message.token, known === undefined || known.tab === tab ? { tab, at: Date.now() } : { tab: AMBIGUOUS, at: Date.now() })
	for (const wake of waiting) wake()
})
const resolve = (tokens) => new Promise((done) => {
	const answer = () => Object.fromEntries(tokens.flatMap((token) => {
		const known = tabs.get(token)
		return known === undefined || known.tab === AMBIGUOUS ? [] : [[token, known.tab]]
	}))
	const check = () => {
		if (tokens.every((token) => tabs.has(token))) finish()
	}
	const finish = () => {
		waiting.delete(check)
		clearTimeout(timer)
		done(answer())
	}
	const timer = setTimeout(finish, 1000)
	waiting.add(check)
	check()
})
chrome.runtime.onMessageExternal.addListener((message, _sender, reply) => {
	if (message?.bark !== "resolve" || !Array.isArray(message.tokens)) return
	const tokens = message.tokens.filter((token) => typeof token === "string" && ${TOKEN}.test(token)).slice(0, 500)
	resolve(tokens).then(reply)
	return true
})
setInterval(() => {
	const old = Date.now() - 60000
	for (const [token, known] of tabs) if (known.at < old) tabs.delete(token)
}, 30000)
`

const content = `addEventListener("bark-tab-ask", (event) => {
	const token = event.detail
	if (typeof token !== "string" || !${TOKEN}.test(token)) return
	chrome.runtime.sendMessage({ bark: "tab", token }, () => void chrome.runtime.lastError)
})
`

/** Its files, by name. */
export const tabIdsFiles = {
	"manifest.json": JSON.stringify(
		{
			manifest_version: 3,
			name: "Bark tabs",
			description: "Tells Bark the id extensions know each of its tabs by.",
			version: "2",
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

/** A fresh token for a page, which only that page and the worker see. */
export const newToken = () => randomBytes(16).toString("hex")

/** Run in a page's main world: hands `token` to Bark's content script there, if it has one. */
export const ask = (token: string) =>
	`dispatchEvent(new CustomEvent("bark-tab-ask", { detail: ${JSON.stringify(token)} }))`
