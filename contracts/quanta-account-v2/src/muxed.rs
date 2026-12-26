//! `M…` addresses: one account shared by many, told apart by a number. An
//! exchange deposit is one, and there the number *is* the destination. So the
//! shield knows the pair, never just the account behind it.

use crate::QuantaError;
use soroban_sdk::{xdr::ToXdr, Address, Bytes, Env, MuxedAddress};

const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
/// Version byte, key, number, checksum (SEP-23).
const LEN: usize = 1 + 32 + 8 + 2;

/// A muxed address can't be kept in storage, so it is put together again when
/// the queue pays.
pub fn join(env: &Env, base: &Address, id: u64) -> Result<MuxedAddress, QuantaError> {
    // ScVal::Address, ScAddress::Account, PublicKey::Ed25519, 32 bytes.
    let x = base.clone().to_xdr(env);
    if x.len() != 44 || x.slice(4..12) != Bytes::from_array(env, &[0; 8]) {
        return Err(QuantaError::InvalidConfig);
    }
    let mut raw = [0u8; LEN];
    raw[0] = 12 << 3;
    x.slice(12..44).copy_into_slice(&mut raw[1..33]);
    raw[33..41].copy_from_slice(&id.to_be_bytes());
    let sum = crc16(&raw[..41]);
    raw[41..].copy_from_slice(&sum.to_le_bytes());
    // 344 bits in groups of five, the last one padded with zeros.
    let mut text = [0u8; 69];
    for (i, c) in text.iter_mut().enumerate() {
        let (byte, bit) = (i * 5 / 8, i * 5 % 8);
        let next = raw.get(byte + 1).copied().unwrap_or(0);
        let pair = u16::from_be_bytes([raw[byte], next]);
        *c = ALPHABET[(pair >> (11 - bit)) as usize & 31];
    }
    Ok(MuxedAddress::from_string_bytes(&Bytes::from_array(
        env, &text,
    )))
}

fn crc16(data: &[u8]) -> u16 {
    data.iter().fold(0, |crc, b| {
        (0..8).fold(crc ^ ((*b as u16) << 8), |c, _| {
            (c << 1) ^ if c & 0x8000 != 0 { 0x1021 } else { 0 }
        })
    })
}
