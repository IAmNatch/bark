/**
 * Bark for the Mac with the smoke run's checks (`bun run dev --smoke`, `smoke/RuneSmoke.ts`): the one entry
 * point that provides them, compiled into `smoke-main` beside the shipped shell (`scripts/rune.ts`).
 */
import { runRune } from "../rune/Rune.ts"
import { runeSmoke } from "../smoke/RuneSmoke.ts"
import { macApplication } from "./application.ts"

await runRune(macApplication, runeSmoke)
