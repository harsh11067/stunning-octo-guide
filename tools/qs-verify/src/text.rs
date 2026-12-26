//! Addresses and amounts as people read them.

use sha2::{Digest, Sha256};

const BASE32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

pub fn sha256(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    parts.iter().for_each(|p| h.update(p));
    h.finalize().into()
}

fn crc16(data: &[u8]) -> u16 {
    data.iter().fold(0, |crc, b| {
        (0..8).fold(crc ^ ((*b as u16) << 8), |c, _| {
            (c << 1) ^ if c & 0x8000 != 0 { 0x1021 } else { 0 }
        })
    })
}

pub fn strkey(version: u8, payload: &[u8]) -> String {
    let mut raw = vec![version];
    raw.extend(payload);
    raw.extend(crc16(&raw).to_le_bytes());
    let mut out = String::new();
    let (mut acc, mut bits) = (0u32, 0);
    for b in raw {
        acc = (acc << 8) | b as u32;
        bits += 8;
        while bits >= 5 {
            bits -= 5;
            out.push(BASE32[(acc >> bits) as usize & 31] as char);
        }
    }
    if bits > 0 {
        out.push(BASE32[(acc << (5 - bits)) as usize & 31] as char);
    }
    out
}

/// The 32 bytes behind a `G…` or `C…`, and its version byte.
pub fn unstrkey(s: &str) -> Option<(u8, [u8; 32])> {
    if s.len() != 56 {
        return None;
    }
    let (mut acc, mut bits, mut raw) = (0u32, 0, Vec::new());
    for c in s.bytes() {
        let v = BASE32.iter().position(|x| *x == c)? as u32;
        acc = ((acc << 5) | v) & 0xffff;
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            raw.push((acc >> bits) as u8);
        }
    }
    let (body, sum) = raw.split_at(33);
    (crc16(body).to_le_bytes() == sum).then(|| (body[0], body[1..].try_into().unwrap()))
}

pub fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn unhex(s: &str) -> Option<Vec<u8>> {
    let s = s.trim();
    if !s.len().is_multiple_of(2) || !s.is_ascii() {
        return None;
    }
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok())
        .collect()
}

/// `1234567` with 5 decimals is `12.34567`.
pub fn amount(n: i128, decimals: u32) -> String {
    let digits = n.unsigned_abs().to_string();
    let d = decimals.min(38) as usize;
    let padded = format!("{digits:0>width$}", width = d + 1);
    let (whole, part) = padded.split_at(padded.len() - d);
    let mut grouped = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i).is_multiple_of(3) {
            grouped.push(',');
        }
        grouped.push(c);
    }
    let part = part.trim_end_matches('0');
    let dot = if part.is_empty() { "" } else { "." };
    format!("{}{grouped}{dot}{part}", if n < 0 { "−" } else { "" })
}

/// Text from the chain or a request can carry control characters that repaint
/// a terminal, or letters that look like others.
pub fn plain(b: &[u8]) -> String {
    b.iter()
        .map(|c| match c {
            0x20..=0x7e => (*c as char).to_string(),
            c => format!("\\x{c:02x}"),
        })
        .collect()
}

/// Addresses that people take for one another, because they look at both ends
/// only. Attackers grind for exactly this.
pub fn lookalike(a: &str, b: &str) -> bool {
    let same = |a: &mut dyn Iterator<Item = char>, b: &mut dyn Iterator<Item = char>| {
        a.zip(b).take_while(|(x, y)| x == y).count()
    };
    // The first letter is the kind of the address and the second is one of
    // four, so neither says much.
    a != b
        && a.len() == b.len()
        && same(&mut a.chars(), &mut b.chars()) >= 4
        && same(&mut a.chars().rev(), &mut b.chars().rev()) >= 4
}
