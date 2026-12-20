/** Tessera's icon names that Bark draws under a name of its own. */
export const GLYPHS = new Map([
	["arrow-left", "back"],
	["arrow-up", "chevron-up"],
	["maximize", "expand"],
	["sparkles", "sparkle"],
	["warning", "zap"],
	["refresh", "reload"],
	["dots", "more"],
	["download", "downloads"],
	["paintbrush", "brush"],
	["keyboard", "key"],
	["volume", "sound"],
	["volume-mute", "muted"],
	["trash", "clear"],
	["folders", "folder"],
	["robot", "agent"],
	["profiles", "space"],
	["dashboard", "auto"],
	["integration", "puzzle"],
])

/** The keys a shortcut shows, one cap each: space-separated, `Ctrl+Shift+T` by `+`, or `⌘⇧T` by glyph. */
export const capsOf = (shortcut: string) => {
	if (shortcut.includes(" ")) return shortcut.split(" ")
	if (/(?<=.)\+(?=.)/.test(shortcut)) return shortcut.split(/(?<=.)\+(?=.)/)
	if (/[⌘⌃⌥⇧⌫⇥↩↑↓←→]/.test(shortcut)) return Array.from(shortcut)
	return [shortcut]
}
