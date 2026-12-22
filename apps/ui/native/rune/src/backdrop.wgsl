// A theme's texture (`ThemeTexture` in `@bark/protocol`), drawn by `metal.rs`.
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

fn hash12(p: vec2f) -> f32 {
    var q = fract(vec3f(p.xyx) * .1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

fn value_noise(p: vec2f) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let s = f * f * f * (f * (f * 6. - 15.) + 10.);
    return mix(
        mix(hash12(i), hash12(i + vec2f(1., 0.)), s.x),
        mix(hash12(i + vec2f(0., 1.)), hash12(i + vec2f(1., 1.)), s.x),
        s.y,
    );
}

// Folds a point over itself a few times, as stirred paint is.
fn stir(p: vec2f, t: f32) -> vec2f {
    var q = p;
    for (var i = 1; i < 5; i++) {
        let n = f32(i);
        q += .52 / n * cos(n * 1.55 * q.yx + vec2f(t * .55 + n * 1.7, 2.4 - t * .42 + n * 2.3));
    }
    return q;
}

// Pools of colour that run into one another.
fn mesh(p: vec2f, t: f32) -> vec2f {
    let q = stir(p * 2.7 + vec2f(1.1, .2), t);
    let pools = .5 + .25 * sin(q.x * 1.9 + 1.3) + .25 * sin(q.y * 1.6 - q.x * .5);
    // A drift down the window, so no two parts of it are the same.
    let ramp = smoothstep(.10, .90, mix(pools, p.y, .22));
    return vec2f(ramp, smoothstep(.62, 1., 1. - ramp) * .8);
}

// Cloth lying in folds: each rises slowly to its crest and drops away behind it.
fn silk(p: vec2f, t: f32) -> vec2f {
    let bend = .30 * sin(p.x * 2.3 + p.y * 1.4 + t * .5) + .16 * sin(p.y * 4.1 - p.x * 2.2 - t * .4);
    let s = (p.y * 1.25 + p.x * 1.05 + bend) * 2.55 + .22 * sin(p.x * 5. - t * .6);
    let f = fract(s);
    let rise = smoothstep(0., .80, f) * (1. - smoothstep(.80, 1., f));
    let crest = exp2(-pow((f - .74) * 9., 2.));
    // No two folds are as deep.
    let depth = .72 + .28 * sin(floor(s) * 2.4 + 1.);
    return vec2f(1. - rise * depth, crest * depth);
}

// Curtains of light: a lit lower edge that wanders, and rays that fade as they climb from it.
fn aurora(p: vec2f, t: f32) -> vec2f {
    var glow = 0.;
    var edge = 0.;
    for (var i = 0; i < 3; i++) {
        let n = f32(i);
        let foot = .36 + n * .27 + .075 * sin(p.x * (4.3 + n) + t * (.5 + .13 * n) + n * 2.1)
            + .03 * sin(p.x * 11. - t * .7 + n);
        let up = foot - p.y;
        let sway = p.x + .035 * sin(p.y * 6. + t * .6 + n * 1.7);
        let rays = .5 + .5 * value_noise(vec2f(sway * (30. + 9. * n) + n * 13., t * .5 + n * 7.));
        let tall = .26 + .22 * value_noise(vec2f(sway * 8. + n * 31., t * .3));
        let lit = smoothstep(-.03, .035, up) * exp(-max(up, 0.) / tall);
        // Where two curtains cross, both show.
        glow = 1. - (1. - glow) * (1. - lit * rays * (1. - .12 * n));
        edge = max(edge, lit * rays * exp(-max(up, 0.) * 14.));
    }
    return vec2f(1. - smoothstep(.02, .92, glow), edge);
}

// One great soft sun, lit from above, and the glow it stands in.
fn halo(p: vec2f, t: f32, focus: f32) -> vec2f {
    let at = vec2f(focus, .60 + .012 * sin(t));
    let radius = .27 + .006 * sin(t * .8);
    let q = p - at;
    let d = length(q);
    let turned = q.y * .9 + q.x * .35;
    let inside = clamp(.5 + turned / radius * .62, 0., 1.);
    let outside = .42 + .58 * (1. - exp(-(d - radius) * 3.1));
    let rim = smoothstep(radius + .012, radius - .012, d);
    let light = smoothstep(.35, -1., turned / radius) * rim;
    return vec2f(mix(outside, inside, rim), light);
}

fn slope(p: vec2f, t: f32) -> vec2f {
    let q = stir(p * 1.15, t);
    return vec2f(clamp(.12 + .82 * p.y + .20 * sin(q.x * 1.8 + q.y), 0., 1.), 0.);
}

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
