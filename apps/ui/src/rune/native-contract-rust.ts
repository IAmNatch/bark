/** Writes the native host's `contract.rs` from `NativeClass` and the overlays' `*_EXIT_MS`. */
import {
	DOWNLOADS_EXIT_MS,
	EXIT_EARLY_MS,
	FIND_EXIT_MS,
	FOLDER_PREVIEW_EXIT_MS,
	ICON_PICKER_EXIT_MS,
	MENU_EXIT_MS,
	NEW_MENU_EXIT_MS,
	PALETTE_EXIT_MS,
	PEEK_EXIT_MS,
	SHEET_EXIT_MS,
	SITE_EXIT_MS,
	THEME_EDITOR_EXIT_MS,
	TOAST_EXIT_MS,
} from "../overlay-exit.ts"

import { NativeClass } from "./native-contract.ts"

/** Each overlay's exit, in milliseconds, by the name Rust's `exit_ms` gives it. */
export const NativeExit = {
	PALETTE: PALETTE_EXIT_MS,
	FIND: FIND_EXIT_MS,
	MENU: MENU_EXIT_MS,
	NEW_MENU: NEW_MENU_EXIT_MS,
	PEEK: PEEK_EXIT_MS,
	SITE: SITE_EXIT_MS,
	ICON_PICKER: ICON_PICKER_EXIT_MS,
	THEME_EDITOR: THEME_EDITOR_EXIT_MS,
	DOWNLOADS: DOWNLOADS_EXIT_MS,
	FOLDER_PREVIEW: FOLDER_PREVIEW_EXIT_MS,
	TOAST: TOAST_EXIT_MS,
	SHEET: SHEET_EXIT_MS,
} as const

const constant = (name: string) => name.toUpperCase().replaceAll("-", "_")
const float = (ms: number) => (Number.isInteger(ms) ? ms + "." : String(ms))

/** `native/rune/src/contract.rs`, as this module says it should be. */
export const renderRustContract = () =>
	[
		"// Generated from apps/ui/src/rune/native-contract-rust.ts by `bun run contract:rune`. Do not edit:",
		"// `NativeContract.test.ts` fails while this differs from what it writes.",
		"#![allow(dead_code)]",
		"",
		"/// The class names the host reads (`NativeClass`).",
		"pub mod cls {",
		...Object.values(NativeClass).map((name) => `    pub const ${constant(name)}: &str = "${name}";`),
		"}",
		"",
		"/// How long each overlay's exit takes, in milliseconds, before the shell takes its view away",
		"/// (`*_EXIT_MS` in `overlay-exit.ts`).",
		"pub mod exit_ms {",
		...Object.entries(NativeExit).map(([name, ms]) => `    pub const ${name}: f32 = ${float(ms)};`),
		"}",
		"",
		"/// How long before the shell takes an overlay's view away its exit is done (`EXIT_EARLY_MS`).",
		`pub const EXIT_EARLY_MS: f32 = ${float(EXIT_EARLY_MS)};`,
		"",
	].join("\n")
