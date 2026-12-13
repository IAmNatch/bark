/**
 * Whether the user asked the system for less motion. It follows the setting live: read `matches` each time
 * it matters, and listen for `change` to hear it turn.
 */
export const motionPreference = () => window.matchMedia("(prefers-reduced-motion: reduce)")
