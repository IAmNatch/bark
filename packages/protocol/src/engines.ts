/**
 * The browser engines a page can open in, as the shell's engine registry names them
 * (`apps/shell/src/engine/registry.ts`). The UI never assumes which exist: it lists what the state gives.
 */
import { Schema } from "effect"

/** An engine's id as its adapter registers it: `Chromium`, `WebKit`, or another engine's. */
export const EngineId = Schema.String.pipe(Schema.brand("EngineId"))
export type EngineId = typeof EngineId.Type

/** An engine a page can open in, with the name to show for it. */
export const EngineChoice = Schema.Struct({ id: EngineId, name: Schema.String })
export type EngineChoice = typeof EngineChoice.Type
