import { runInNewContext } from "node:vm"
import { expect, it } from "vitest"
import { applyToggle, DARK_READER, nextToggle } from "./dark-reader.ts"

interface ToggleClick {
	readonly target: {
		readonly closest: (selector: string) => {
			readonly classList: { readonly contains: (name: string) => boolean }
		}
	}
}
interface WorkerMessage {
	readonly type: string
	readonly data?: { readonly enabled: boolean }
}

const location = { href: `chrome-extension://${DARK_READER}/ui/popup/index.html` }

it("follows only global Dark Reader clicks and keeps the last change while the receiver loads", async () => {
	let click = (_button: string) => {}
	let subscriptions = 0
	const popup = {
		window: {},
		location,
		chrome: { runtime: { id: DARK_READER } },
		setTimeout,
		clearTimeout,
		document: {
			addEventListener: (type: string, handler: (event: ToggleClick) => void) => {
				expect(type).toBe("click")
				subscriptions++
				click = (button) =>
					handler({
						target: {
							closest: (selector: string) => {
								expect(selector).toBe(".header__app-toggle .toggle__btn")
								return { classList: { contains: (name: string) => name === button } }
							},
						},
					})
			},
		},
	}
	const first = runInNewContext(nextToggle, popup)
	click("unrecognized")
	click("toggle__on")
	expect(await first).toBe(true)
	click("toggle__on")
	click("toggle__off")
	expect(await runInNewContext(nextToggle, popup)).toBe(false)
	expect(subscriptions).toBe(1)
})

it("sends one boolean to the matching worker and respects automation and extension identity", async () => {
	const messages: WorkerMessage[] = []
	const settings = { enabled: true, automation: { enabled: true }, siteList: ["example.org"] }
	const runtime = {
		id: DARK_READER,
		sendMessage: (message: WorkerMessage) => {
			messages.push(message)
			return { data: { settings } }
		},
	}
	const popup = { location, chrome: { runtime } }
	expect(await runInNewContext(applyToggle(false), popup)).toBe(false)
	settings.automation.enabled = false
	expect(await runInNewContext(applyToggle(true), popup)).toBe(true)
	expect(await runInNewContext(applyToggle(false), popup)).toBe(true)
	runtime.id = "other"
	expect(await runInNewContext(applyToggle(false), popup)).toBe(false)
	expect(messages).toEqual([
		{ type: "ui-bg-get-data" },
		{ type: "ui-bg-get-data" },
		{ type: "ui-bg-get-data" },
		{ type: "ui-bg-change-settings", data: { enabled: false } },
	])
})
