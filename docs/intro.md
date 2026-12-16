# The intro

On first launch, Bark plays a sound as the dog pops up on grainy paper, opens its eye, crouches
and hops. The ear and hind leg appear as it springs up.
Colour floods in behind it and the window opens through its eye onto the browser. Its paper and ink are light
or dark as the window is. A click or any key skips it, and **Help > Replay Intro** (or Replay Intro in the
command palette) shows it again. It is drawn in the overlay view (`Intro.ts`), and `intro.json` in the
profile directory records that it has played.

## The onboarding

On that first launch the window does not open straight away. As Arc's did, the intro goes on into a few
steps on the same paper: the dog steps up out of the way and each step shows under it, one thing to decide
at a time, with Return for its main button and **Not Now** to pass it by.

- **Welcome to Bark**, which also asks whether to share anonymous usage (see [Usage data](privacy-and-telemetry.md)): it says
  what is sent and what never is (including the daily anonymous count when sharing is off), in a row with
  a tick like the Arc step's, ticked until it is pressed, and **What Bark shares**, a link in the note under
  it, which opens the privacy policy (`barkbrowser.com/privacy`) in a Little Arc over the steps. The tick,
  as it stands, is the answer once the user goes on from the step; nothing is sent before then.
- **Bring Arc with you**, on a computer that has Arc with something in it (macOS and Windows): its tabs
  (Favorites and every space's pinned tabs), its sign-ins (macOS) and its extensions, each to tick or leave.
  It is the import sheet's import in three ticks, and File → Import from Arc… still has every space and
  extension to choose from later. The import carries on behind the steps after it, and behind the browser.
- **Bring your bookmarks**, on a computer with Chrome or its kind: the profile to bring, when there are a
  few, and its bookmarks and history, each to tick or leave, as the sheet has them.
- **Make it yours**: the themes, with the browser drawn in small in the one picked. The paper turns dark
  under a dark theme, as the window it opens onto will be.
- **Open links in Bark**, unless Bark is the default browser already: Make Bark the Default Browser,
  which macOS asks to confirm. On Windows it says first that Settings is where Bark is chosen.

After the last step the dog comes back to the middle, and the window opens through its eye as it does
after the intro alone. Nothing is asked twice: like the intro, the onboarding is marked seen as it
starts, and every step is a thing the browser also has a menu item for. **Help > Welcome to Bark…** (or
the command palette) shows it again; **Replay Intro** plays the intro without it.

The shell says the intro has steps after it (`Overlay.Intro.onboarding`) and reads Arc and looks for
Chrome while the dog is built, into the same `BrowserState.arcImport` and `BrowserState.chromiumImport`
the sheets show. The shared Effect UI program owns the phases, skip behavior and step decisions.
[Onboarding](../apps/ui/src/Onboarding.ts) reads the same browser state on both renderers.

## Rune on macOS

[Rune](../apps/ui/native/rune/src/intro.rs) draws the paper, colour, grain and dog using cached
textures. [Welcome](../apps/ui/src/rune/Welcome.ts) lays out the controls and live theme preview.
The build waits for the first cover frame. On macOS 14 and later, a Metal display link supplies
a drawable and the target presentation time for each frame. All tracks sample that same time.
Rune prepares the mark and bloom textures while the paper is still and rests between steps.
The silhouette grows from just below its centre. It pivots at the paws during the hop and
crossfades to the [full mark](../assets/brand/mark-color.svg). During the reveal only the
dog enlarges, with its eye fixed over the opening.
[Core Animation](../apps/ui/native/rune/Intro.swift) opens a grainy mask through the eye over
the live browser. Reduce Motion replaces the hop and reveal with fades.
A serial audio queue prepares, plays and fades the startup sound off the main thread.

Run `bun run test:rune:native` to exercise first launch on a temporary profile with muted audio. It logs
frame submission times by phase, including time waiting for a Metal drawable. Where available,
it also reports frame intervals from Metal presentation timestamps. Rune stops drawing the dog once the
clear part of the mask covers it. The compositor finishes the reveal. Rune wakes once, when the mask
has cleared the window, to draw an empty frame, so that no cover is left under the mask when it comes off.

## Electron

The web renderer rehearses the build, opening and steps under the still cover to warm its shaders.
It waits for even frames for up to four seconds before starting the first beat.

## Sound

The sound is `apps/ui/public/intro.mp3`: ["Startup sound computer"](https://freesound.org/people/xkeril/sounds/827123/)
by xkeril, from Freesound, which its author put in the public domain (CC0). The animation is timed to its
notes: the beats (`INTRO_BEATS` in `introBeats.ts`) are defined once, and both renderers follow them.
