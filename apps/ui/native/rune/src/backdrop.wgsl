// A theme's texture (`ThemeTexture` in `@bark/protocol`), drawn by `metal.rs`, after `shapes.wgsl`.
//
// It is drawn in two steps. `field` says, for a point of the window, how far along the theme's three
// colours it is and how much light falls there: smooth, and the only costly part, so a window keeps it
// in a small picture and works it out again only while it flows or is resized. `paint` turns that into
// colour at each pixel: the grain, which moves a point along the colours, so one breaks up into the next
// as spray paint does, and the film over it.
//
// Every colour drawn is a mix of the theme's own, but for the light and the film, which are held to what
// the plain backdrop's are. The theme's inks are picked for contrast with those colours (`theme.ts`), so
// no texture can take the sidebar's text below it.

const MESH: u32 = 1u;
const SILK: u32 = 2u;
const AURORA: u32 = 3u;
const HALO: u32 = 4u;
const DITHER: u32 = 5u;

// `p` is measured in the part's own height, from its top left.
fn field(kind: u32, p: vec2f, t: f32, focus: f32) -> vec2f {
    switch kind {
        case 2u: { return silk(p, t); }
        case 3u: { return aurora(p, t); }
        case 4u: { return halo(p, t, focus); }
        case 5u: { return slope(p, t); }
        default: { return mesh(p, t); }
    }
}

struct Ink { start: vec3f, middle: vec3f, end: vec3f, light: bool }

fn along(ink: Ink, ramp: f32) -> vec3f {
    let t = clamp(ramp, 0., 1.) * 2.;
    return select(mix(ink.middle, ink.end, t - 1.), mix(ink.start, ink.middle, t), t < 1.);
}

// An 8 by 8 ordered dither, from -.5 to .5.
fn bayer(cell: vec2<u32>) -> f32 {
    var v = 0u;
    let q = cell.x ^ cell.y;
    for (var i = 0u; i < 3u; i++) {
        v |= ((q >> i) & 1u) << (5u - 2u * i);
        v |= ((cell.y >> i) & 1u) << (4u - 2u * i);
    }
    return (f32(v) + .5) / 64. - .5;
}

// `pixel` counts device pixels from the part's corner, `scale` of them to a point, so the grain holds
// still as the texture flows under it. `grain` runs from 0 to 1.
fn paint(ink: Ink, kind: u32, at: vec2f, pixel: vec2f, scale: f32, grain: f32) -> vec3f {
    var ramp = at.x;
    if (kind == DITHER) {
        let cell = vec2<u32>(floor(pixel / (3. * scale)));
        ramp = floor(ramp * 6. + .5 + bayer(cell)) / 6.;
    }
    // Grain a little over half a point across, whatever the screen, and a finer one within it.
    let fine = hash12(floor(pixel));
    let coarse = hash12(floor(pixel / max(scale * .75, 1.)) + 91.7);
    let speck = (fine + coarse) - 1.;
    if (kind != DITHER) { ramp += speck * grain * .55; }
    var rgb = along(ink, ramp);
    rgb = mix(rgb, vec3f(1.), at.y * select(.05, .34, ink.light));
    // The film, laid as `mix-blend-mode: overlay` lays the plain backdrop's: strongest on a middling
    // colour and faint on a dark or a light one.
    rgb += speck * grain * .55 * min(rgb, 1. - rgb);
    return clamp(rgb, vec3f(0.), vec3f(1.));
}
