# Themes

As in Arc, a theme is one to three colours (more blend as a gradient), an intensity (how much of the
desktop shows through), film grain, and Light, Dark or Auto, which follows the system. Click the Bark mark
at the sidebar's foot, or run Edit Theme…, for the editor, a popover over the page in the overlay view: drag the handles on the colour pad, add or drop
colours with `+` and `−`, and pick a theme below. Edits to a preset save a copy. **Import from Arc** reads
Arc's `StorableSidebar.json` (where it is, see [Importing from Arc](importing.md)) and adds each Arc space's theme, named after the
space; without Arc on the computer, pick that file copied from another one. Themes are saved to `themes.json` in
the profile.

## Textures

The row under the themes shows the theme in each texture, in its own colours. Smooth is the plain gradient.
The others are drawn by a shader ([`backdrop.wgsl`](../apps/ui/native/rune/src/backdrop.wgsl)):

- **Mesh**: pools of colour that run into one another.
- **Silk**: cloth lying in folds.
- **Aurora**: curtains of light.
- **Halo**: a great soft sun, behind the middle of the sidebar.
- **Dither**: a gradient in an ordered dither.

In these the grain moves each point along the colours, so one breaks up into the next, as well as laying a
film over them. Every colour drawn is a mix of the theme's, plus no more light than a Smooth theme has, so the
sidebar's text keeps its contrast. A theme of one colour is given a neighbour to draw with.

A texture flows for about three seconds as its theme comes on and then holds still, so a window at rest draws no
frames for it. It does not flow under Reduce Motion. The shapes are kept in a small picture and drawn again only
as they flow or the window is resized ([`texture.rs`](../apps/ui/native/rune/src/texture.rs)).

## Presets

Ten presets follow the system appearance. Honey, Poppy, Lilac and Mint stay light. Lagoon, Midnight,
Orchid and Ember stay dark. You can switch any of them to Auto in the theme editor.

Afterglow (Mesh), Satin (Silk), Borealis (Aurora), Solstice (Halo) and Arcade (Dither) have a texture and follow
the system. Sherbet (Mesh) stays light.
