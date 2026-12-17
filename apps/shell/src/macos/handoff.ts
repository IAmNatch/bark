import { homedir } from "node:os"
import { join } from "node:path"

/**
 * Where Restart to Update leaves the old window's last frame for its stand-in and the new Bark
 * (`Handoff.swift`): `frame.png`, `handoff.json` and, once the stand-in is on screen, `held`. One folder for
 * the installed app, which is the only Bark that updates.
 */
export const HANDOFF_DIR = join(homedir(), "Library", "Caches", "dev.bark.browser", "Handoff")

/** The stand-in is on screen once it has written this, with its process. */
export const HELD_FILE = "held"
