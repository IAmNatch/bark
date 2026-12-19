/** Shared by static style fallbacks and the linked native player. */
import { time } from "@mapletechlabs/tessera/sheets"

export const easeOutCurve: [number, number, number, number] = [0.32, 0.72, 0, 1]
export const easeOut = (ms: number) => time(ms, easeOutCurve)
export const raisedTile = { scale: 1.06, turn: -4 }
export const navRow = { height: 40, gap: 2 }
