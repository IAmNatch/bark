import type { ExtensionPopup, Extensions } from "@bark/engine"
import { Effect, Option, type Scope } from "effect"

export const DARK_READER = "eimadpbcbfnmbkopoojfekhnkhdbieeh"
const popupURL = `chrome-extension://${DARK_READER}/ui/popup/index.html`

// A storage write doesn't change the running worker. Listen only for Dark Reader's
// global on/off control in its own popup. No site list, account or page data crosses
// engines. The timeout renews the listener within the native request deadline.
export const nextToggle = `new Promise(resolve => {
 if (location.href !== "${popupURL}" || globalThis.chrome?.runtime?.id !== "${DARK_READER}") return resolve(null)
 // Keep the latest intent even if the other engine is still opening its document.
 const key = Symbol.for("bark.darkReader.toggle")
 if (!window[key]) {
   const state = window[key] = {}
   document.addEventListener("click", event => {
     const button = event.target.closest?.(".header__app-toggle .toggle__btn")
     if (!button || !(button.classList.contains("toggle__on") || button.classList.contains("toggle__off"))) return
     state.value = button.classList.contains("toggle__on")
     state.consume?.()
   }, true)
 }
 const state = window[key]
 const timer = setTimeout(() => {
   delete state.consume
   resolve("waiting")
 }, 8000)
 state.consume = () => {
   if (typeof state.value !== "boolean") return
   clearTimeout(timer)
   resolve(state.value)
   delete state.value
   delete state.consume
 }
 state.consume()
})`

// Use the popup's own change command. The receiving document is never watched,
// so applying a setting there cannot echo the same change back.
export const applyToggle = (enabled: boolean) => `(async () => {
 if (location.href !== "${popupURL}" || globalThis.chrome?.runtime?.id !== "${DARK_READER}") return false
 const reply = await chrome.runtime.sendMessage({type:"ui-bg-get-data"})
 const settings = reply?.data?.settings
 if (typeof settings?.enabled !== "boolean" || settings.automation?.enabled) return false
 if (settings.enabled !== ${enabled}) {
  await chrome.runtime.sendMessage({type:"ui-bg-change-settings",data:{enabled:${enabled}}})
 }
 return true
})()`

export const followDarkReader = (
	popup: ExtensionPopup,
	others: ReadonlyArray<Pick<Extensions, "popupDocument">>,
	scope: Scope.Scope,
) => {
	const documents = others.flatMap((other) => Option.toArray(other.popupDocument))
	if (popup.extension !== DARK_READER || !documents.length) return Effect.void
	return Effect.gen(function* () {
		while (popup.isOpen()) {
			const value = yield* popup.page.run(nextToggle, "await")
			if (value === "waiting") continue
			if (typeof value !== "boolean") return
			yield* Effect.forEach(
				documents,
				(document) =>
					Effect.scoped(
						Effect.gen(function* () {
							const page = yield* document(DARK_READER)
							yield* page.run(applyToggle(value), "await")
						}),
					).pipe(
						Effect.timeout("5 seconds"),
						Effect.ignore({ log: "Debug", message: "Dark Reader did not accept the setting" }),
					),
				{ concurrency: "unbounded", discard: true },
			)
		}
	}).pipe(Effect.ignore, Effect.forkIn(scope), Effect.asVoid)
}
