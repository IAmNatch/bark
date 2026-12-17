/** An ARIA boolean state (`aria-pressed`, `aria-expanded`, …) as the attribute spells it. */
export const ariaFlag = (on: boolean): "true" | "false" => (on ? "true" : "false")
