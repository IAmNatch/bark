/**
 * Whether a run of Bark from the workspace is headless: it shows no window, has no Dock icon and never
 * becomes the active app, so it takes nothing from a person at the same Mac (`native/macos/Headless.swift`).
 *
 * Headless is the default for every run nobody is watching: a smoke run, and a run from no terminal, which
 * is how agents and scripts start one. A person's `bun run dev` in a terminal shows Bark as before.
 * `--visible` (or `BARK_VISIBLE=1`) shows it anyway, to watch a run; `--headless` (or `BARK_HEADLESS=1`)
 * hides it anyway.
 */

/** A run's mode, why it is that, and its arguments without the flags that chose it. */
export interface LaunchMode {
	readonly headless: boolean
	readonly reason: string
	readonly args: ReadonlyArray<string>
}

const flags = new Set(["--visible", "--headless"])

/** Variables that say an agent runs this command, beside the missing terminal. */
const AGENT_VARIABLES = ["CLAUDECODE", "CODEX_SANDBOX", "CI"] as const

export const launchMode = (
	args: ReadonlyArray<string>,
	env: Readonly<Record<string, string | undefined>>,
	terminal: boolean,
): LaunchMode => {
	const rest = args.filter((arg) => !flags.has(arg))
	const mode = (headless: boolean, reason: string): LaunchMode => ({ headless, reason, args: rest })
	if (args.includes("--visible") || env.BARK_VISIBLE === "1") return mode(false, "asked to be visible")
	if (args.includes("--headless") || env.BARK_HEADLESS === "1") return mode(true, "asked to be headless")
	if (args.includes("--smoke") || args.includes("--fuzz")) return mode(true, "a smoke run")
	const agent = AGENT_VARIABLES.find((name) => (env[name] ?? "") !== "")
	if (agent) return mode(true, `run by an agent (${agent} is set)`)
	if (!terminal) return mode(true, "run from no terminal")
	return mode(false, "run from a terminal")
}

/** The line a launch prints, so whoever reads its output knows what it shows and how to change it. */
export const announce = ({ headless, reason }: LaunchMode) =>
	headless
		? `Bark runs headless (${reason}): no window, no Dock icon, no focus taken. Pass --visible to watch it.`
		: `Bark runs visible (${reason}). Agents and scripts: pass --headless, or leave the terminal out.`
