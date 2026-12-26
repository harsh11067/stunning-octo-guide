//! What both decoders produce. If they disagree about anything in here, the
//! program refuses to go on.

use crate::text;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Val {
    Void,
    Bool(bool),
    U32(u32),
    I32(i32),
    U64(u64),
    I64(i64),
    Timepoint(u64),
    Duration(u64),
    U128(u128),
    I128(i128),
    /// Shown as bytes: nobody pays in these.
    U256([u8; 32]),
    I256([u8; 32]),
    Bytes(Vec<u8>),
    String(Vec<u8>),
    Symbol(String),
    Vec(Vec<Val>),
    Map(Vec<(Val, Val)>),
    Address(Address),
}

#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Address {
    Account([u8; 32]),
    Contract([u8; 32]),
    /// One account or contract, and a number behind it.
    MuxedAccount([u8; 32], u64),
    MuxedContract([u8; 32], u64),
}

/// One call somebody is asked to allow, and the calls below it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Node {
    /// `None`: deploys a contract.
    pub call: Option<Call>,
    pub below: Vec<Node>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Call {
    pub contract: Address,
    pub func: String,
    pub args: Vec<Val>,
}

/// An authorization entry, as far as a QuantaSwitch account can sign it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Entry {
    /// The payload names the address too (protocol 27 and later).
    pub v2: bool,
    pub account: Address,
    pub nonce: i64,
    pub until_ledger: u32,
    pub signature: Val,
    pub root: Node,
    /// `sha256(HashIdPreimage)`: what every signature is about.
    pub payload: [u8; 32],
}

impl Node {
    /// This call and all below it, in the order the network checks them.
    pub fn all(&self) -> Vec<&Node> {
        let mut out = vec![self];
        self.below.iter().for_each(|n| out.extend(n.all()));
        out
    }
}

impl Address {
    /// Without the number of a muxed address.
    pub fn base(&self) -> Address {
        match self {
            Address::MuxedAccount(k, _) => Address::Account(*k),
            Address::MuxedContract(k, _) => Address::Contract(*k),
            a => a.clone(),
        }
    }
    pub fn number(&self) -> Option<u64> {
        match self {
            Address::MuxedAccount(_, n) | Address::MuxedContract(_, n) => Some(*n),
            _ => None,
        }
    }
}

impl std::fmt::Display for Address {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Address::Account(k) => f.write_str(&text::strkey(6 << 3, k)),
            Address::Contract(k) => f.write_str(&text::strkey(2 << 3, k)),
            Address::MuxedAccount(k, n) => {
                let mut b = k.to_vec();
                b.extend(n.to_be_bytes());
                f.write_str(&text::strkey(12 << 3, &b))
            }
            Address::MuxedContract(k, n) => {
                write!(f, "{} number {n}", Address::Contract(*k))
            }
        }
    }
}

impl Val {
    pub fn vec(&self) -> Option<&[Val]> {
        match self {
            Val::Vec(v) => Some(v),
            _ => None,
        }
    }
    pub fn address(&self) -> Option<&Address> {
        match self {
            Val::Address(a) => Some(a),
            _ => None,
        }
    }
    pub fn i128(&self) -> Option<i128> {
        match self {
            Val::I128(n) => Some(*n),
            _ => None,
        }
    }
    pub fn u32(&self) -> Option<u32> {
        match self {
            Val::U32(n) => Some(*n),
            _ => None,
        }
    }
    pub fn u64(&self) -> Option<u64> {
        match self {
            Val::U64(n) => Some(*n),
            _ => None,
        }
    }
    pub fn bytes(&self) -> Option<&[u8]> {
        match self {
            Val::Bytes(b) => Some(b),
            _ => None,
        }
    }
    pub fn symbol(&self) -> Option<&str> {
        match self {
            Val::Symbol(s) => Some(s),
            _ => None,
        }
    }
    /// A field of a struct.
    pub fn get(&self, name: &str) -> Option<&Val> {
        match self {
            Val::Map(m) => m
                .iter()
                .find(|(k, _)| k.symbol() == Some(name))
                .map(|(_, v)| v),
            _ => None,
        }
    }
    /// A variant of an enum, and what it carries.
    pub fn variant(&self) -> Option<(&str, &[Val])> {
        let (tag, rest) = self.vec()?.split_first()?;
        Some((tag.symbol()?, rest))
    }
}
