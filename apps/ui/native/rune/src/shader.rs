//! A theme's own shader: WGSL a person wrote in the theme editor, or an agent through `theme_save`, or
//! that came with a synced theme. It gives one function,
//!
//! ```wgsl
//! fn shade(p: vec2f, t: f32, aspect: f32) -> vec2f
//! ```
//!
//! how far along the theme's colours a point is and how much light falls there, in place of `field`'s
//! (`backdrop.wgsl`). It never says a colour, so a theme's inks stay readable on whatever it draws.
//!
//! Nobody vouches for this code, and the window draws it, so `compile` lets in only what cannot take the
//! window down: it must pass naga's validator, reach nothing of the GPU's but its own numbers, and have a
//! limit on its work. Every turn of a loop starts by paying what its body costs out of a purse of `PURSE` a
//! point has in all, which ends a loop that never would; and what the code costs with each loop taken once
//! has to be under `MOST_WORK`. A shader that does not get in is drawn as Mesh.
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use wgpu::naga;

/// `MAX_SHADER_LENGTH` in `@bark/protocol`.
pub const LONGEST: usize = 6000;
/// Steps the loops of a shader have for a point, all told. With `MOST_WORK` that is some 6 billion for a
/// window's picture of the shapes, a few milliseconds of a laptop's GPU, and only while it flows.
const PURSE: u64 = 40_000;
/// Steps a point may cost besides, with each loop taken once.
const MOST_WORK: u64 = 40_000;
/// What loop `n` pays until its body's cost is known, `UNPRICED + n`: `Work` finds each by it.
const UNPRICED: u32 = 4_000_000_000;
/// The largest value a shader may name, in bytes.
const LARGEST: u32 = 4096;
/// Sliders a shader has at most (`MAX_SHADER_SLIDERS`): the uniform's room.
pub const KNOBS: usize = 8;
/// Turns the loops of Bark's own shapes take at most.
const OWN_TURNS: u64 = 5;

const SHAPES: &str = include_str!("shapes.wgsl");
const SIGNATURE: &str = "fn shade(p: vec2f, t: f32, aspect: f32) -> vec2f";

/// What every shapes' pass is told, a theme's own and Bark's (`texture.rs`), and the triangle it covers.
pub const PASS: &str = r"
struct BarkField { kind: f32, time: f32, focus: f32, aspect: f32, size: vec2f, pad: vec2f, knobs: array<vec4f, 2> }
@group(0) @binding(0) var<uniform> bark_field: BarkField;
@vertex fn vs(@builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
    return vec4f(f32(vi & 1u) * 4. - 1., f32(vi >> 1u) * 4. - 1., 0., 1.);
}
";

/// Why a shader was not let in, and the line of it that says so, counted from 1.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Problem {
    pub line: Option<u32>,
    pub message: String,
}

impl Problem {
    fn new(line: Option<u32>, message: impl Into<String>) -> Self {
        Self { line, message: message.into() }
    }
}

/// A shader let in: the whole of the pass it draws the shapes with.
#[derive(Debug)]
pub struct Program {
    pub wgsl: String,
    /// The same before its loops were priced, which tells it from another.
    draft: String,
}

/// A shader as a theme has it: its program, which shaders that differ only by their sliders share, and
/// where the sliders are.
#[derive(Clone, Debug)]
pub struct Shader {
    pub program: Arc<Program>,
    pub knobs: [f32; KNOBS],
    /// No other source had, or will have, this number.
    pub id: u32,
}

fn identifier(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// The source with its comments blank, every other character where it was.
fn without_comments(source: &str) -> Result<String, Problem> {
    let mut out = String::with_capacity(source.len());
    let mut chars = source.chars().peekable();
    let mut line = 1;
    while let Some(c) = chars.next() {
        match (c, chars.peek()) {
            ('/', Some('/')) => {
                while chars.next_if(|c| *c != '\n').is_some() {}
            }
            ('/', Some('*')) => {
                let began = line;
                let mut depth = 0;
                let mut last = c;
                // `/*` nests in WGSL.
                loop {
                    let Some(c) = chars.next() else {
                        return Err(Problem::new(Some(began), "this comment never ends"));
                    };
                    match (last, c) {
                        ('/', '*') => (depth, last) = (depth + 1, ' '),
                        ('*', '/') => (depth, last) = (depth - 1, ' '),
                        _ => last = c,
                    }
                    if c == '\n' {
                        out.push('\n');
                        line += 1;
                    }
                    if depth == 0 {
                        break;
                    }
                }
                out.push(' ');
            }
            _ => {
                line += u32::from(c == '\n');
                out.push(c);
            }
        }
    }
    Ok(out)
}

/// The words of a source, each with where it ends and its line.
fn words(source: &str) -> impl Iterator<Item = (&str, usize, u32)> {
    let mut at = 0;
    let mut line = 1;
    std::iter::from_fn(move || {
        let rest = &source[at..];
        let start = at + rest.find(identifier)?;
        line += source[at..start].matches('\n').count() as u32;
        let end = source[start..].find(|c| !identifier(c)).map_or(source.len(), |n| start + n);
        at = end;
        Some((&source[start..end], end, line))
    })
}

/// A slider: `const SCALE = 2.4; // 0.5..6`, a number and the range it may take, on a line of its own.
/// `shaderSliders` in `@bark/protocol` reads them the same.
fn knob(line: &str) -> Option<(&str, f32)> {
    let (code, note) = line.split_once("//")?;
    let (name, value) = code.trim().strip_prefix("const ")?.strip_suffix(';')?.split_once('=')?;
    let name = name.split_once(':').map_or(Some(name), |(name, ty)| (ty.trim() == "f32").then_some(name))?.trim();
    let number = |text: &str| {
        let plain = !text.is_empty() && text.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | '-'));
        text.parse::<f32>().ok().filter(|_| plain)
    };
    let (least, most) = note.split_whitespace().next()?.split_once("..")?;
    let named = name.starts_with(|c: char| c.is_ascii_alphabetic()) && name.chars().all(identifier);
    (named && number(least)? < number(most)?).then_some((name, number(value.trim())?))
}

/// `code` with each loop's body paying for its turns, at a price to be set, and how many loops it has.
fn metered(code: &str) -> (String, usize) {
    let mut out = String::with_capacity(code.len() + 64);
    let mut copied = 0;
    let mut loops = 0;
    for (word, end, _) in words(code) {
        if end < copied || !matches!(word, "for" | "while" | "loop") {
            continue;
        }
        // Neither a `for`'s head nor a `while`'s condition can hold a brace: the next one opens the body.
        let Some(open) = code[end..].find('{').map(|n| end + n + 1) else { continue };
        out.push_str(&code[copied..open]);
        let price = UNPRICED as usize + loops;
        out.push_str(&format!("if (bark_work < {price}u) {{ break; }} bark_work -= {price}u;"));
        copied = open;
        loops += 1;
    }
    out.push_str(&code[copied..]);
    (out, loops)
}

/// The names of Bark's own that a shader may call, which it cannot give to something else.
fn helpers() -> impl Iterator<Item = &'static str> {
    SHAPES.lines().filter_map(|line| line.strip_prefix("fn ")?.split('(').next())
}

/// The whole pass for a shader's `code`, comments gone, with `knobs` its sliders in order.
fn pass(code: &str, knobs: &[&str]) -> (String, usize) {
    let (code, loops) = metered(code);
    let set: String = knobs
        .iter()
        .enumerate()
        .map(|(i, name)| format!("    {name} = bark_field.knobs[{}][{}];\n", i / 4, i % 4))
        .collect();
    // The shader comes first, so its lines are the module's.
    let whole = format!(
        "{code}\n{SHAPES}\n{PASS}
var<private> bark_work: u32;
// The middle of the window's sidebar, on the scale of `p.x`; of a swatch, its middle.
var<private> sidebar: f32;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {{
    bark_work = {PURSE}u;
    sidebar = bark_field.focus;
{set}    let at = shade(pos.xy / bark_field.size * vec2f(bark_field.aspect, 1.), bark_field.time, bark_field.aspect);
    return vec4f(clamp(at, vec2f(0.), vec2f(1.)), 0., 0.);
}}
"
    );
    (whole, loops)
}

/// What a point costs in a module's functions at most.
struct Work<'a> {
    module: &'a naga::Module,
    /// Of each function so far, its own steps with those it calls.
    calls: Vec<u64>,
    /// What a turn of each loop that pays for them costs, by its number.
    turns: Vec<Option<u64>>,
    /// Whether a loop was found that does not pay, or two that pay as one.
    unpaid: bool,
    /// Whether the function now counted is Bark's, whose loops do not pay.
    own: bool,
}

impl Work<'_> {
    fn function(&mut self, function: &naga::Function) -> u64 {
        self.own = function.name.as_deref().is_some_and(|name| helpers().any(|own| own == name));
        self.block(&function.body, function)
    }

    fn block(&mut self, block: &naga::Block, function: &naga::Function) -> u64 {
        use naga::{Expression, Statement};
        block.iter().fold(0, |sum: u64, statement| {
            let cost = match statement {
                Statement::Emit(range) => range
                    .clone()
                    .map(|at| match function.expressions[at] {
                        // `pow`, `sin` and their kind.
                        Expression::Math { .. } => 4,
                        _ => 1,
                    })
                    .sum(),
                Statement::Block(inner) => self.block(inner, function),
                Statement::If { accept, reject, .. } => {
                    1 + self.block(accept, function) + self.block(reject, function)
                }
                Statement::Switch { cases, .. } => {
                    1 + cases.iter().map(|case| self.block(&case.body, function)).sum::<u64>()
                }
                Statement::Loop { body, continuing, .. } => {
                    let turn = 1 + self.block(body, function) + self.block(continuing, function);
                    if self.own {
                        turn.saturating_mul(OWN_TURNS)
                    } else {
                        match self.payment(body, function).and_then(|n| self.turns.get_mut(n)) {
                            Some(price @ None) => *price = Some(turn),
                            _ => self.unpaid = true,
                        }
                        // What is before the payment, a `while`'s condition, is taken once more than is paid for.
                        turn
                    }
                }
                // naga keeps functions in an order where each calls only those before it.
                Statement::Call { function, .. } => {
                    self.calls.get(function.index()).copied().unwrap_or(u64::MAX).saturating_add(2)
                }
                _ => 1,
            };
            sum.saturating_add(cost)
        })
    }

    /// The number of the loop with this body, by the payment `metered` put at its start.
    fn payment(&self, body: &naga::Block, function: &naga::Function) -> Option<usize> {
        use naga::{Expression, Literal, Statement};
        body.iter().find_map(|statement| match statement {
            Statement::Block(inner) => self.payment(inner, function),
            Statement::If { condition, .. } => {
                let Expression::Binary { op: naga::BinaryOperator::Less, left, right } = function.expressions[*condition]
                else {
                    return None;
                };
                let Expression::Load { pointer } = function.expressions[left] else { return None };
                let Expression::GlobalVariable(var) = function.expressions[pointer] else { return None };
                let Expression::Literal(Literal::U32(price)) = function.expressions[right] else { return None };
                let purse = self.module.global_variables[var].name.as_deref() == Some("bark_work");
                purse.then(|| price.checked_sub(UNPRICED))?.map(|n| n as usize)
            }
            _ => None,
        })
    }

    /// What a point costs with each loop taken once, and a turn of each of the `loops`; none when one of
    /// them could go on without paying.
    fn of(module: &naga::Module, loops: usize) -> Option<(u64, Vec<u64>)> {
        let mut work = Work { module, calls: Vec::new(), turns: vec![None; loops], unpaid: false, own: false };
        for (_, function) in work.module.functions.iter() {
            let cost = work.function(function);
            work.calls.push(cost);
        }
        let mut most: u64 = 0;
        for entry in &work.module.entry_points {
            work.own = false;
            most = most.max(work.block(&entry.function.body, &entry.function));
        }
        // A loop in a function nothing calls is priced too: naga keeps every function.
        let turns = work.turns.into_iter().collect::<Option<_>>()?;
        (!work.unpaid).then_some((most, turns))
    }
}

/// Lets a shader in with its loops priced, or says why not. `lines` is how many are its own.
fn admit(wgsl: &str, loops: usize, lines: u32) -> Result<String, Problem> {
    let at = |line: Option<u32>| line.filter(|line| *line <= lines);
    let module = naga::front::wgsl::parse_str(wgsl).map_err(|error| {
        let line = error.location(wgsl).map(|place| place.line_number);
        match at(line) {
            // The call to it is Bark's: what is wrong there is what `shade` takes or gives.
            None if line.is_some() => Problem::new(None, format!("`shade` must be written `{SIGNATURE}`")),
            line => Problem::new(line, error.message()),
        }
    })?;
    let own = |name: &Option<String>| matches!(name.as_deref(), Some("bark_field"));
    if module
        .global_variables
        .iter()
        .any(|(_, var)| var.space != naga::AddressSpace::Private && !own(&var.name))
        || module.entry_points.len() != 2
        || !module.overrides.is_empty()
    {
        return Err(Problem::new(
            None,
            "a theme's shader has only functions, constants and private variables: no entry points, bindings or overrides",
        ));
    }
    let large = |ty: &naga::Type| ty.inner.try_size(module.to_ctx()).is_none_or(|size| size > LARGEST);
    if module.types.iter().any(|(_, ty)| large(ty)) {
        return Err(Problem::new(None, format!("a value is larger than {LARGEST} bytes")));
    }
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
        .validate(&module)
        .map_err(|error| {
            let line = error.location(wgsl).map(|place| place.line_number);
            let mut message = error.as_inner().to_string();
            let mut cause = std::error::Error::source(error.as_inner());
            while let Some(why) = cause {
                message = why.to_string();
                cause = why.source();
            }
            Problem::new(at(line), message)
        })?;
    // A loop this did not find would run for as long as it liked.
    let Some((most, turns)) = Work::of(&module, loops) else {
        return Err(Problem::new(None, "a loop is written in a way Bark cannot limit"));
    };
    if most > MOST_WORK {
        return Err(Problem::new(
            None,
            format!("too much work for each point: about {most} steps, where {MOST_WORK} may be taken"),
        ));
    }
    Ok(turns.iter().enumerate().fold(wgsl.to_owned(), |priced, (n, turn)| {
        priced.replace(&format!("{}u", UNPRICED as usize + n), &format!("{turn}u"))
    }))
}

/// The program for `source`, from `known` when one is the same but for its sliders, and those.
fn compile(source: &str, known: impl Fn(&str) -> Option<Arc<Program>>) -> Result<(Arc<Program>, [f32; KNOBS]), Problem> {
    if source.len() > LONGEST {
        return Err(Problem::new(None, format!("a shader may be {LONGEST} characters long")));
    }
    let code = without_comments(source)?;
    let mut shade = false;
    let mut last = "";
    for (word, _, line) in words(&code) {
        if word.starts_with("bark_") {
            return Err(Problem::new(Some(line), "names that start with `bark_` are Bark's"));
        }
        if last == "fn" {
            shade |= word == "shade";
            if helpers().any(|own| own == word) || matches!(word, "vs" | "fs") {
                return Err(Problem::new(Some(line), format!("`{word}` is one of Bark's own: call it, or pick another name")));
            }
        }
        last = word;
    }
    if !shade {
        return Err(Problem::new(None, format!("write `{SIGNATURE}`")));
    }
    let lines = code.matches('\n').count() as u32 + 1;
    let mut names = Vec::new();
    let mut knobs = [0.; KNOBS];
    // A slider's number is a variable set before each point, so moving it builds nothing again.
    let mut turned = String::with_capacity(code.len());
    for (line, stripped) in source.split('\n').zip(code.split('\n')) {
        match knob(line).filter(|(name, _)| stripped.contains(name) && names.len() < KNOBS) {
            Some((name, value)) if stripped.trim_start().starts_with("const ") => {
                knobs[names.len()] = value;
                names.push(name);
                turned.push_str(&format!("var<private> {name}: f32;"));
            }
            _ => turned.push_str(stripped),
        }
        turned.push('\n');
    }
    let build = |code: &str, names: &[&str]| {
        let (draft, loops) = pass(code, names);
        match known(&draft) {
            Some(program) => Ok(program),
            None => admit(&draft, loops, lines).map(|wgsl| Arc::new(Program { wgsl, draft })),
        }
    };
    if !names.is_empty()
        && let Ok(program) = build(&turned, &names)
    {
        return Ok((program, knobs));
    }
    // One used where only a constant may be (an array's length, a loop's whole number) stays a constant.
    Ok((build(&code, &[])?, [0.; KNOBS]))
}

/// How many sources are kept: a `Look`'s six bits for its kind, less Bark's own eight.
const ROOM: usize = 56;
/// The first kind that is a theme's own shader.
pub const FIRST: u8 = 8;

/// Every source lately drawn, by the place its `Look` names it by. A drag of a slider is a source a step.
#[derive(Default)]
struct Shelf {
    places: Vec<(String, Result<Shader, Problem>)>,
    /// Places, the least lately used first.
    order: VecDeque<u8>,
    made: u32,
}

fn shelf() -> std::sync::MutexGuard<'static, Shelf> {
    static SHELF: OnceLock<Mutex<Shelf>> = OnceLock::new();
    SHELF.get_or_init(Mutex::default).lock().unwrap_or_else(PoisonError::into_inner)
}

impl Shelf {
    fn touch(&mut self, place: u8) {
        self.order.retain(|each| *each != place);
        self.order.push_back(place);
    }

    fn place(&mut self, source: &str) -> u8 {
        if let Some(place) = self.places.iter().position(|(each, _)| each == source) {
            self.touch(place as u8);
            return place as u8;
        }
        let known = |draft: &str| {
            self.places.iter().find_map(|(_, shader)| {
                shader.as_ref().ok().filter(|shader| shader.program.draft == draft).map(|shader| shader.program.clone())
            })
        };
        let made = compile(source, known);
        self.made += 1;
        let entry = (source.to_owned(), made.map(|(program, knobs)| Shader { program, knobs, id: self.made }));
        let place = if self.places.len() < ROOM {
            self.places.push(entry);
            self.places.len() as u8 - 1
        } else {
            let place = self.order.pop_front().unwrap_or(0);
            self.places[usize::from(place)] = entry;
            place
        };
        self.touch(place);
        place
    }
}

/// The kind a `Look` calls `source` by; none when it is not let in.
pub fn kind(source: &str) -> Option<u8> {
    let mut shelf = shelf();
    let place = shelf.place(source);
    shelf.places[usize::from(place)].1.is_ok().then_some(FIRST + place)
}

/// The shader a kind names, for as long as it is kept.
pub fn of(kind: u8) -> Option<Shader> {
    let place = kind.checked_sub(FIRST)?;
    let mut shelf = shelf();
    let shader = shelf.places.get(usize::from(place))?.1.clone().ok()?;
    shelf.touch(place);
    Some(shader)
}

/// Why `source` is not let in, if it is not.
pub fn problem(source: &str) -> Option<Problem> {
    let mut shelf = shelf();
    let place = shelf.place(source);
    shelf.places[usize::from(place)].1.as_ref().err().cloned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const RINGS: &str = "// Rings round the sidebar.
const COUNT = 6.5; // 1..12 how many
const EDGE: f32 = 0.2; // 0..1
fn wave(d: f32) -> f32 { return .5 + .5 * sin(d); }
fn shade(p: vec2f, t: f32, aspect: f32) -> vec2f {
    let d = distance(p, vec2f(.2, .5)) * COUNT * 6.28 - t;
    return vec2f(wave(d), smoothstep(1. - EDGE, 1., wave(d)) * .5);
}
";

    fn built(source: &str) -> Result<(Arc<Program>, [f32; KNOBS]), Problem> {
        compile(source, |_| None)
    }

    fn refused(source: &str) -> Problem {
        built(source).expect_err("it is let in")
    }

    fn shade(body: &str) -> String {
        format!("fn shade(p: vec2f, t: f32, aspect: f32) -> vec2f {{\n{body}\n}}")
    }

    #[test]
    fn a_slider_moves_with_the_program_it_had() {
        let (program, knobs) = built(RINGS).unwrap();
        assert_eq!(knobs[..3], [6.5, 0.2, 0.]);
        let moved = built(&RINGS.replace("6.5", "9")).unwrap();
        assert_eq!((moved.0.wgsl == program.wgsl, moved.1[0]), (true, 9.));
        // The shelf hands the same one back, so its pipeline is not built again.
        let [a, b] = [RINGS.to_owned(), RINGS.replace("6.5", "2")].map(|source| of(kind(&source).unwrap()).unwrap());
        assert!(Arc::ptr_eq(&a.program, &b.program) && a.id != b.id);
    }

    #[test]
    fn only_a_number_with_its_range_is_a_slider() {
        assert_eq!(knob("  const A_1 = -2.5; // -3..0.5 drift"), Some(("A_1", -2.5)));
        for line in ["const A = 2.;", "const A = 2.; // about 2", "const A = 2.; // 3..1", "let A = 2.; // 0..3",
            "const A = 1. + 1.; // 0..3", "const A: i32 = 2; // 0..3", "const A = 2.; // ..3"] {
            assert_eq!(knob(line), None, "{line}");
        }
        // Where only a constant will do, it is one.
        let whole = format!("const N = 3; // 1..6\n{}", shade("var s = 0.; for (var i = 0; i < N; i++) { s += .1; } return vec2f(s, 0.);"));
        assert_eq!(built(&whole).unwrap().1, [0.; KNOBS]);
    }

    #[test]
    fn a_problem_names_the_line_it_is_on() {
        let typo = refused(&shade("let a = p.x;\n/* two\nlines */ return vec2f(b, 0.);"));
        assert_eq!(typo.line, Some(4));
        assert!(typo.message.contains('b'), "{}", typo.message);
        assert_eq!(refused(&shade("return vec2f(1.;")).line, Some(2));
        assert_eq!(refused("fn other() {}").line, None);
        assert!(refused("fn shade(p: vec2f) -> f32 { return 1.; }").message.contains(SIGNATURE));
        assert_eq!(refused(&format!("\nfn mesh() {{}}\n{}", shade("return p;"))).line, Some(2));
        assert_eq!(refused(&format!("/* never\n{}", shade("return p;"))).line, Some(1));
    }

    #[test]
    fn a_shader_reaches_nothing_but_its_own_numbers() {
        let plain = shade("return p;");
        for extra in [
            "@group(0) @binding(1) var<storage, read_write> loot: array<u32>;",
            "@compute @workgroup_size(1) fn go() {}",
            "@group(1) @binding(0) var other: texture_2d<f32>;",
            "override A: f32 = 1.;",
            "var<private> big: array<vec4f, 4096>;",
            "var<private> huge: array<array<vec4f, 65535>, 65535>;",
            "fn peek() -> f32 { return bark_field.time; }",
            "fn refill() { bark_work = 9u; }",
        ] {
            assert!(built(&format!("{extra}\n{plain}")).is_err(), "{extra}");
        }
    }

    #[test]
    fn a_loop_that_never_ends_is_ended() {
        for body in [
            "loop { }  return p;",
            "while true { } return p;",
            "for (;;) { continue; } return p;",
            "var i = 0; loop { i++; continuing { break if i < 0; } } return p;",
        ] {
            let (program, _) = built(&shade(body)).unwrap_or_else(|error| panic!("{body}: {error:?}"));
            assert_eq!(program.wgsl.matches("bark_work -= ").count(), 1, "{body}");
            assert!(!program.wgsl.contains(&UNPRICED.to_string()[..6]), "{body}: a loop has no price");
        }
    }

    #[test]
    fn each_loop_pays_what_its_own_turn_costs() {
        // The dear one is called first, and nothing calls the last.
        let source = format!(
            "fn dear(p: vec2f) -> f32 {{ var s = 0.; for (var i = 0; i < 9; i++) {{ s += fbm(p + s); }} return s; }}
            {}
            fn idle() {{ loop {{ }} }}",
            shade("var s = 0.; while s < 3. { s += 1.; } return vec2f(dear(p), s);")
        );
        let (program, _) = built(&source).unwrap();
        let prices: Vec<u32> = program
            .wgsl
            .split("bark_work -= ")
            .skip(1)
            .map(|rest| rest.split('u').next().unwrap().parse().unwrap())
            .collect();
        let [dear, cheap, idle] = prices[..] else { panic!("{prices:?}") };
        assert!(dear > 10 * cheap && cheap > idle && idle > 0, "{prices:?}");
        // A number of the shader's own that looks like an unpriced loop's does not pass for one.
        assert!(built(&shade(&format!("for (var i = 0u; i < {UNPRICED}u; i++) {{ }} return p;"))).is_ok());
    }

    #[test]
    fn a_shader_too_dear_for_every_point_is_refused() {
        // Doubles 40 times over, with no loop in it.
        let mut source = "fn go0(x: f32) -> f32 { return sin(x); }\n".to_owned();
        for i in 1..40 {
            source += &format!("fn go{i}(x: f32) -> f32 {{ return go{0}(x) + go{0}(x + 1.); }}\n", i - 1);
        }
        assert!(refused(&(source + &shade("return vec2f(go39(p.x), 0.);"))).message.contains("too much work"));
        let deep = "s += aurora(p * s, t).x; ".repeat(60);
        assert!(refused(&shade(&format!("var s = 0.; for (var i = 0; i < 9; i++) {{ {deep} }} return vec2f(s, 0.);"))).message.contains("too much work"));
        // A warped, layered one is well inside it.
        built(&shade("var s = 0.; for (var i = 0; i < 5; i++) { s += fbm(stir(p * 3., t) + f32(i)) * .2; } return vec2f(s, mesh(p, t).y);")).unwrap();
    }

    #[test]
    fn every_starter_is_let_in_with_its_sliders() {
        let protocol = include_str!("../../../../../packages/protocol/src/shader.ts");
        let starters: Vec<_> =
            protocol.split("shader: `").skip(1).map(|rest| rest.split('`').next().unwrap()).collect();
        assert!(starters.len() >= 6, "{}", starters.len());
        for starter in starters {
            let (_, knobs) = built(starter).unwrap_or_else(|problem| panic!("{starter}\n{problem:?}"));
            // Three each: `knob` and `shaderSliders` read the same lines.
            assert_eq!(knobs.iter().filter(|knob| **knob != 0.).count(), 3, "{starter}");
        }
    }

    #[test]
    fn nesting_without_end_is_an_error_and_not_a_crash() {
        for body in [
            format!("return {}p{};", "(".repeat(2500), ")".repeat(2500)),
            format!("return {}p;", "-".repeat(5000)),
            format!("{}{} return p;", "{".repeat(2500), "}".repeat(2500)),
            format!("if true {{}} {} return p;", "else if true {} ".repeat(300)),
        ] {
            // Whatever it says of them, it comes back.
            let _ = built(&shade(&body));
        }
    }

    #[test]
    fn the_shelf_forgets_the_oldest() {
        let source = |n: usize| shade(&format!("return p * {n}.5;"));
        let first = kind(&source(0)).unwrap();
        let id = of(first).unwrap().id;
        for n in 1..=ROOM * 2 {
            kind(&source(n)).unwrap();
        }
        assert!(of(first).is_none_or(|now| now.id != id));
        assert_eq!(kind("fn nothing() {}"), None);
        assert!(problem("fn nothing() {}").is_some());
    }
}
