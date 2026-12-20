/** Shared by static style fallbacks and the linked native player. */
import { NAV_ROW, RAISED_TILE } from "../../design/Tokens.ts"
import { time } from "./Slice.ts"

export const easeOutCurve: [number, number, number, number] = [0.32, 0.72, 0, 1]
export const easeOut = (ms: number) => time(ms, easeOutCurve)
export const raisedTile = RAISED_TILE
export const navRow = NAV_ROW
