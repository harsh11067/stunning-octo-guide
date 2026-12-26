//! The first decoder: written by hand, from the definition of the format, for
//! exactly what can stand in an authorization entry. Everything else is an
//! error. It never falls back and never skips.

use crate::{
    text::sha256,
    value::{Address, Call, Entry, Node, Val},
};

const DEPTH: u32 = 24;

struct Reader<'a> {
    all: &'a [u8],
    at: usize,
}
type R<T> = Result<T, String>;

impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> R<&'a [u8]> {
        let end = self.at.checked_add(n).filter(|e| *e <= self.all.len());
        let end = end.ok_or("the data ends too early")?;
        let out = &self.all[self.at..end];
        self.at = end;
        Ok(out)
    }
    fn array<const N: usize>(&mut self) -> R<[u8; N]> {
        Ok(self.take(N)?.try_into().unwrap())
    }
    fn u32(&mut self) -> R<u32> {
        Ok(u32::from_be_bytes(self.array()?))
    }
    fn u64(&mut self) -> R<u64> {
        Ok(u64::from_be_bytes(self.array()?))
    }
    fn bool(&mut self) -> R<bool> {
        match self.u32()? {
            0 => Ok(false),
            1 => Ok(true),
            n => Err(format!("{n} is neither yes nor no")),
        }
    }
    /// Length, bytes, and zeros up to a multiple of four.
    fn blob(&mut self, max: usize) -> R<&'a [u8]> {
        let n = self.u32()? as usize;
        if n > max {
            return Err(format!("{n} bytes where {max} are allowed"));
        }
        let out = self.take(n)?;
        if self.take((4 - n % 4) % 4)?.iter().any(|b| *b != 0) {
            return Err("something is hidden in the padding".into());
        }
        Ok(out)
    }
    /// How many items follow. Each takes four bytes at least.
    fn count(&mut self) -> R<usize> {
        let n = self.u32()? as usize;
        if n > (self.all.len() - self.at) / 4 {
            return Err("a list longer than the data".into());
        }
        Ok(n)
    }
    fn symbol(&mut self) -> R<String> {
        let b = self.blob(32)?;
        let ok = |c: &u8| c.is_ascii_alphanumeric() || *c == b'_';
        if !b.iter().all(ok) {
            return Err("a name with strange characters".into());
        }
        Ok(b.iter().map(|c| *c as char).collect())
    }

    fn address(&mut self) -> R<Address> {
        match self.u32()? {
            0 => match self.u32()? {
                0 => Ok(Address::Account(self.array()?)),
                n => Err(format!("unknown kind of key {n}")),
            },
            1 => Ok(Address::Contract(self.array()?)),
            2 => {
                let n = self.u64()?;
                Ok(Address::MuxedAccount(self.array()?, n))
            }
            5 => {
                let n = self.u64()?;
                Ok(Address::MuxedContract(self.array()?, n))
            }
            n => Err(format!("unknown kind of address {n}")),
        }
    }

    fn val(&mut self, depth: u32) -> R<Val> {
        let depth = depth.checked_sub(1).ok_or("nested too deeply")?;
        Ok(match self.u32()? {
            0 => Val::Bool(self.bool()?),
            1 => Val::Void,
            3 => Val::U32(self.u32()?),
            4 => Val::I32(self.u32()? as i32),
            5 => Val::U64(self.u64()?),
            6 => Val::I64(self.u64()? as i64),
            7 => Val::Timepoint(self.u64()?),
            8 => Val::Duration(self.u64()?),
            9 => Val::U128(u128::from_be_bytes(self.array()?)),
            10 => Val::I128(i128::from_be_bytes(self.array()?)),
            11 => Val::U256(self.array()?),
            12 => Val::I256(self.array()?),
            13 => Val::Bytes(self.blob(usize::MAX)?.to_vec()),
            14 => Val::String(self.blob(usize::MAX)?.to_vec()),
            15 => Val::Symbol(self.symbol()?),
            16 => {
                if !self.bool()? {
                    return Err("a list that isn't there".into());
                }
                let n = self.count()?;
                Val::Vec((0..n).map(|_| self.val(depth)).collect::<R<_>>()?)
            }
            17 => {
                if !self.bool()? {
                    return Err("a table that isn't there".into());
                }
                let n = self.count()?;
                let pair = |r: &mut Self| Ok((r.val(depth)?, r.val(depth)?));
                Val::Map((0..n).map(|_| pair(self)).collect::<R<_>>()?)
            }
            18 => Val::Address(self.address()?),
            n => return Err(format!("unknown kind of value {n}")),
        })
    }

    fn node(&mut self, depth: u32) -> R<Node> {
        let depth = depth.checked_sub(1).ok_or("nested too deeply")?;
        let call = match self.u32()? {
            0 => {
                let contract = self.address()?;
                let func = self.symbol()?;
                let n = self.count()?;
                let args = (0..n).map(|_| self.val(DEPTH)).collect::<R<_>>()?;
                Some(Call {
                    contract,
                    func,
                    args,
                })
            }
            kind @ (1 | 2) => {
                // Deploying is all we need to know, but the bytes have to be
                // walked to find what follows.
                match self.u32()? {
                    0 => {
                        self.address()?;
                        self.take(32)?;
                    }
                    n => return Err(format!("unknown way to deploy {n}")),
                }
                match self.u32()? {
                    0 => {
                        self.take(32)?;
                    }
                    n => return Err(format!("unknown kind of code {n}")),
                }
                if kind == 2 {
                    for _ in 0..self.count()? {
                        self.val(DEPTH)?;
                    }
                }
                None
            }
            n => return Err(format!("unknown kind of call {n}")),
        };
        let n = self.count()?;
        let below = (0..n).map(|_| self.node(depth)).collect::<R<_>>()?;
        Ok(Node { call, below })
    }
}

pub fn entry(raw: &[u8], network: &[u8; 32]) -> R<Entry> {
    let mut r = Reader { all: raw, at: 0 };
    let v2 = match r.u32()? {
        1 => false,
        2 => true,
        0 => {
            return Err("this is signed by the sender of the transaction, not by an account".into())
        }
        n => return Err(format!("unknown kind of credentials {n}")),
    };
    let from = r.at;
    let account = r.address()?;
    let address = &raw[from..r.at];
    let nonce = r.u64()?;
    let until_ledger = r.u32()?;
    let signature = r.val(DEPTH)?;
    let from = r.at;
    let root = r.node(DEPTH)?;
    if r.at != raw.len() {
        return Err("there is more data after the end".into());
    }
    let kind: u32 = if v2 { 10 } else { 9 };
    let payload = sha256(&[
        &kind.to_be_bytes(),
        network,
        &nonce.to_be_bytes(),
        &until_ledger.to_be_bytes(),
        if v2 { address } else { &[] },
        &raw[from..],
    ]);
    Ok(Entry {
        v2,
        account,
        nonce: nonce as i64,
        until_ledger,
        signature,
        root,
        payload,
    })
}

/// One value on its own, such as what a ledger entry holds.
pub fn val(raw: &[u8]) -> R<Val> {
    let mut r = Reader { all: raw, at: 0 };
    let v = r.val(DEPTH)?;
    if r.at != raw.len() {
        return Err("there is more data after the end".into());
    }
    Ok(v)
}
