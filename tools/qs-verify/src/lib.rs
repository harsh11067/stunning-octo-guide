//! See `docs/v3/VERIFIER.md`.

pub mod chain;
pub mod meaning;
pub mod ours;
pub mod sign;
pub mod text;
pub mod theirs;
pub mod value;

use value::Entry;

/// Both decoders, and nothing unless they agree on every detail.
pub fn decode(raw: &[u8], network: &[u8; 32]) -> Result<Entry, String> {
    let (a, b) = (ours::entry(raw, network), theirs::entry(raw, network));
    match (a, b) {
        (Ok(a), Ok(b)) if a == b => Ok(a),
        (Ok(_), Ok(_)) => Err("the two decoders read different things. Don't sign this".into()),
        (Err(e), Err(_)) => Err(e),
        (Err(e), _) | (_, Err(e)) => {
            Err(format!("only one of the two decoders can read this: {e}"))
        }
    }
}
