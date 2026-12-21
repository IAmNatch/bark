# The intro

On first launch a warm ribbon of light opens around the full Bark mark. On macOS the
cover fills the screen until the mark fades, then the window returns to its previous size.
Click the arrow under **A browser for you.** or press Return or Space to begin setup.
A click or key during the animation skips directly to the first step.

**Help > Welcome to Bark…** plays the entire welcome again. **Help > Replay Intro** keeps
the shorter ink animation and its own music. Bark records first launch in the profile's
`intro.json`.

![The full Bark mark above the warm ribbon](images/welcome-mark.webp)

## Setup

Each step has a primary action you can take with Return. Optional steps also have **Not Now**.
The browser preview shows the selected theme and gives the form the full width in narrow windows.

![The privacy step beside a live theme preview](images/welcome-setup.webp)

- **Welcome to Bark** asks whether to [share anonymous usage](privacy-and-telemetry.md).
  The switch is on initially. Bark applies your choice when you continue. The card explains the daily
  count when sharing is off. **What Bark shares** opens the privacy policy in a Little Arc.
- **Bring Arc with you**, on a computer that has Arc with something in it (macOS and Windows): its tabs
  (Favorites and every space's pinned tabs), its sign-ins (macOS) and its extensions, each to tick or leave.
  It is the import sheet's import in three ticks, and File → Import from Arc… still has every space and
  extension to choose from later. The import carries on behind the steps after it, and behind the browser.
- **Bring your bookmarks**, on a computer with Chrome or its kind: the profile to bring, when there are a
  few, and its bookmarks and history, each to tick or leave, as the sheet has them.
- **Make it yours** lets you try themes in place. The panel, buttons, mark, light behind the preview
  and browser chrome change together. The same choice carries through to your browser.
- **Open links in Bark**, unless Bark is the default browser already: Make Bark the Default Browser,
  which macOS asks to confirm. On Windows it says first that Settings is where Bark is chosen.

After setup the browser opens through the dog's eye. Bark looks for Arc and Chromium profiles
while the intro plays. The [intro](../apps/ui/src/Intro.ts) handles timing and skipping, and
[onboarding](../apps/ui/src/Onboarding.ts) reads the same browser state as the import sheets.

## Rune on macOS

[Rune](../apps/ui/native/rune/src/intro.rs) draws the paper, colour, grain and dog using cached
textures. [Welcome](../apps/ui/src/rune/Welcome.ts) lays out the controls and live theme preview.
The build waits for the first cover frame. On macOS 14 and later, a Metal display link supplies
a drawable and the target presentation time for each frame. All tracks sample that same time.
The [ribbon shader](../apps/ui/native/rune/src/welcome.wgsl) runs in one pass. The gradient
changes only the paint of the [brand mark](../assets/brand/mark-color.svg), so the eye, ear
and leg remain transparent. Reduce Motion holds the ribbon still and fades the mark in.
[Core Animation](../apps/ui/native/rune/Intro.swift) opens a grainy mask through the eye over
the live browser. Reduce Motion replaces the hop and reveal with fades.
A serial audio queue prepares, plays and fades the startup sound off the main thread.

Run `bun run test:rune:native` to exercise first launch on a temporary profile with muted audio. It logs
frame submission times by phase, including time waiting for a Metal drawable. Where available,
it also reports frame intervals from Metal presentation timestamps. Rune stops drawing the dog once the
clear part of the mask covers it. The compositor finishes the reveal. Rune wakes once, when the mask
has cleared the window, to draw an empty frame, so that no cover is left under the mask when it comes off.

## Sound and photographs

The welcome uses a 7.34-second mix of [glass low smooth](https://freesound.org/people/platomica/sounds/787900/)
by platomica (CC0), layered at three pitches. The higher note arrives as the invitation appears.
Skipping or continuing early fades the sound over 300 ms.

Replay Intro uses [Startup sound computer](https://freesound.org/people/xkeril/sounds/827123/)
by xkeril (CC0). Both timelines use [the same beat definitions](../apps/ui/src/introBeats.ts).

The gallery in `apps/ui/public/onboarding` uses five photos from Unsplash.
The left column shows a [lagoon](https://images.unsplash.com/photo-1519451241324-20b4ea2c4220)
and a [desert road](https://images.unsplash.com/photo-1500530855697-b586d89ba3ee).
The right column shows [waves](https://images.unsplash.com/photo-1518837695005-2083093ee35b),
a [pool](https://images.unsplash.com/photo-1613490493576-7fde63acd811) and a
[beach](https://images.unsplash.com/photo-1507525428034-b723cf961d3e).
