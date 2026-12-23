// The shapes a theme's texture is made of, and the noise they are drawn with. A theme's own shader
// (`shader.rs`) may call any of these: `docs/themes.md` and `SHADER_HELPERS` (`@bark/protocol`) name them.
//
// Each takes a point measured in the part's own height, from its top left, and the clock, and gives how far
// along the theme's colours it is and how much light falls there, both from 0 to 1.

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

// Noise at four sizes, each half the one before, from 0 to 1.
fn fbm(p: vec2f) -> f32 {
    var q = p;
    var sum = 0.;
    var share = .5333;
    for (var i = 0; i < 4; i++) {
        sum += value_noise(q) * share;
        // Turned as it shrinks, so the grids of the four never line up.
        q = mat2x2f(1.6, 1.2, -1.2, 1.6) * q + 17.3;
        share *= .5;
    }
    return sum;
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

