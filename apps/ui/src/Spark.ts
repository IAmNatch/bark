/**
 * A burst of short lines out of a button the moment a quick action is done (Copy Link, a screenshot), as
 * React Bits' Click Spark draws them. It is drawn while the button shows its check, so it plays once when
 * the check appears; Rune draws the burst round the button's centre (`.spark`, `motion::burst`).
 */
import type { Html } from "@effect/ui/html"
import { NativeClass } from "./rune/native-contract.ts"

const RAYS = 8

export const Spark = <M>(h: Html.H<M>) =>
	h.span
		.class(NativeClass.spark)
		.attr("aria-hidden", "true")
		.children(...Array.from({ length: RAYS }, () => h.span.class("spark-ray")))
