//! Rows of numbers the shell writes in one attribute, space separated: `NumberRow` in
//! `apps/ui/src/native-contract.ts` says each one's form, `numberRow` in `Wire.ts` writes them,
//! and `contract::rows` carries the formats here. A row is read as its form says or refused:
//! a word where a number goes, a number left out where none may be, a row too short or too long.
//! A refused row draws as if the attribute were not there, and says so once on stderr.

use super::contract::rows::Format;
use std::collections::HashSet;
use std::fmt;
use std::str::FromStr;
use std::sync::{LazyLock, Mutex};

/// What a row is made of: `f32` for what is drawn, `f64` for what a reader is told.
pub(super) trait Number: FromStr + Copy {
    fn finite(self) -> bool;
}
impl Number for f32 {
    fn finite(self) -> bool {
        self.is_finite()
    }
}
impl Number for f64 {
    fn finite(self) -> bool {
        self.is_finite()
    }
}

/// Why a row was refused.
#[derive(Debug, PartialEq)]
pub(super) enum RowError {
    /// A word, or a number that is not finite, where a number goes.
    NotANumber(String),
    /// A number left out, `-`, at this place, in a row whose numbers may not be.
    LeftOut(usize),
    /// Fewer numbers than the row has, in a row whose numbers may not be left out.
    Short { wanted: usize, got: usize },
    /// More words after the numbers than the row takes.
    Long { words: usize, got: usize },
}

impl fmt::Display for RowError {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        match self {
            RowError::NotANumber(word) => write!(f, "\"{word}\" is not a number"),
            RowError::LeftOut(at) => write!(f, "number {} is left out", at + 1),
            RowError::Short { wanted, got } => write!(f, "{got} of its {wanted} numbers"),
            RowError::Long { words, got } => {
                write!(f, "{got} words after its numbers, not {words} at most")
            }
        }
    }
}

/// Up to four trailing words stored inline on the stack (matching `contract::rows::ALL`).
const MAX_WORDS: usize = 4;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Words<'a> {
    items: [&'a str; MAX_WORDS],
    len: usize,
}

impl<'a> std::ops::Deref for Words<'a> {
    type Target = [&'a str];
    fn deref(&self) -> &[&'a str] {
        &self.items[..self.len]
    }
}

impl<'a> PartialEq<Vec<&'a str>> for Words<'a> {
    fn eq(&self, other: &Vec<&'a str>) -> bool {
        &**self == other.as_slice()
    }
}

/// A row as read: its numbers, `None` where one is left out, and the words after them.
#[derive(Debug, PartialEq)]
pub(super) struct Row<'a, T, const N: usize> {
    pub numbers: [Option<T>; N],
    pub words: Words<'a>,
}

impl<T: Number + Default, const N: usize> Row<'_, T, N> {
    /// Every number, in a row none of whose may be left out (any that is reads 0).
    pub fn all(&self) -> [T; N] {
        self.numbers.map(Option::unwrap_or_default)
    }
}

/// `value` read as `form` says, with zero heap allocations.
pub(super) fn read<T: Number, const N: usize>(
    form: Format<N>,
    value: &str,
) -> Result<Row<'_, T, N>, RowError> {
    let mut tokens = value.split(' ');
    let mut numbers = [None; N];
    for (at, slot) in numbers.iter_mut().enumerate() {
        *slot = match tokens.next() {
            None if form.free => break,
            None => return Err(RowError::Short { wanted: N, got: at }),
            Some("-") if form.free => None,
            Some("-") => return Err(RowError::LeftOut(at)),
            Some(token) => match token.parse::<T>() {
                Ok(number) if number.finite() => Some(number),
                _ => return Err(RowError::NotANumber(token.into())),
            },
        };
    }
    let mut items = [""; MAX_WORDS];
    let mut len = 0;
    while let Some(token) = tokens.next() {
        if len >= form.words || len >= MAX_WORDS {
            let extra = 1 + tokens.count();
            return Err(RowError::Long {
                words: form.words,
                got: len + extra,
            });
        }
        items[len] = token;
        len += 1;
    }
    Ok(Row {
        numbers,
        words: Words { items, len },
    })
}

/// `value` read as a row of `count` numbers, which may be left out where `free`, and `words` words.
#[cfg_attr(not(test), allow(dead_code))]
pub(super) fn numbers<T: Number>(
    count: usize,
    free: bool,
    words: usize,
    value: &str,
) -> Result<(Vec<Option<T>>, Vec<&str>), RowError> {
    let mut tokens = value.split(' ');
    let mut numbers = Vec::with_capacity(count);
    for at in 0..count {
        numbers.push(match tokens.next() {
            None if free => break,
            None => return Err(RowError::Short { wanted: count, got: at }),
            Some("-") if free => None,
            Some("-") => return Err(RowError::LeftOut(at)),
            Some(token) => match token.parse::<T>() {
                Ok(number) if number.finite() => Some(number),
                _ => return Err(RowError::NotANumber(token.into())),
            },
        });
    }
    let after: Vec<&str> = tokens.collect();
    if after.len() > words {
        return Err(RowError::Long { words, got: after.len() });
    }
    Ok((numbers, after))
}

static REFUSED: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);

/// The attribute `value`, the row `form` names, read; `None` where it is not there or refused.
pub(super) fn attr<T: Number, const N: usize>(
    form: Format<N>,
    value: Option<&str>,
) -> Option<Row<'_, T, N>> {
    let value = value?;
    read(form, value)
        .map_err(|error| {
            let said = format!("{}=\"{value}\"", form.name);
            if REFUSED.lock().is_ok_and(|mut refused| refused.insert(said.clone())) {
                eprintln!("rune: {said} is not a row it reads: {error}");
            }
        })
        .ok()
}

#[cfg(test)]
mod tests {
    use super::super::contract::rows;
    use super::*;

    #[test]
    fn reads_a_row_as_its_format_says() {
        let pin = read::<f32, 4>(rows::PIN, "0 6 - 6").unwrap();
        assert_eq!(pin.numbers, [Some(0.), Some(6.), None, Some(6.)]);
        let short = read::<f32, 7>(rows::BEFORE, "-2").unwrap();
        assert_eq!(short.numbers[..2], [Some(-2.), None]);
        let ring = read::<f32, 2>(rows::FOCUS_RING, "2 -2 bar-accent").unwrap();
        assert_eq!((ring.all(), &*ring.words), ([2., -2.], &["bar-accent"][..]));
    }

    #[test]
    fn refuses_what_does_not_fit() {
        let wide = RowError::NotANumber("wide".into());
        assert_eq!(read::<f32, 4>(rows::PIN, "0 wide 0 0"), Err(wide));
        assert_eq!(read::<f32, 2>(rows::TUCKED, "3 -"), Err(RowError::LeftOut(1)));
        assert_eq!(read::<f32, 3>(rows::PILE, "10 18"), Err(RowError::Short { wanted: 3, got: 2 }));
        assert_eq!(read::<f32, 2>(rows::TUCKED, "3 6 9"), Err(RowError::Long { words: 0, got: 1 }));
        assert_eq!(read::<f64, 3>(rows::METER, "NaN 0 1"), Err(RowError::NotANumber("NaN".into())));
        assert_eq!(attr::<f32, 2>(rows::TUCKED, Some("3")), None);
    }
}
