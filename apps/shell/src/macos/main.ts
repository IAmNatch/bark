/** Bark for the Mac. */
import { runRune } from "../rune/Rune.ts"
import { macApplication } from "./application.ts"

// A verified update can pay macOS's first-launch cost before the restart. Never start the
// browser, open a window or acquire a profile during this check.
if (process.argv[2] !== "--update-preflight") await runRune(macApplication)
