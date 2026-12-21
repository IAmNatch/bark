import type { History, ShellCommand, Extension } from "@bark/protocol"
import type { Site } from "./catalog.ts"

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string) {
	const el = document.createElement(tag)
	if (className) el.className = className
	if (text !== undefined) el.textContent = text
	return el
}
export function button(label: string, run: () => void, className = "") {
	const el = element("button", className, label)
	el.type = "button"
	el.onclick = run
	return el
}

/** The document's lifetime ends on a navigation, refresh, tab switch or reset. */
export interface PageContext {
	readonly body: HTMLElement
	readonly signal: AbortSignal
	readonly url: URL
	readonly site: Site
	readonly muted: boolean
	readonly extensions: readonly Extension[]
	readonly history: History
	readonly saved: readonly { url: string; title: string }[]
	navigate(input: string): void
	open(input: string): void
	send(command: ShellCommand): void
	state<T>(key: string, initial: () => T): T
	notice(text: string): void
	refresh(): void
	finding(site: string, button: HTMLElement): void
}
