use soroban_sdk::{contracttype, Address, Bytes, BytesN, Env, Vec};

/// Migration phase. The discriminants are ordered: a phase only ever increases.
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Phase {
    Classical = 0,
    Armed = 1,
    Hybrid = 2,
    PostQuantum = 3,
}

/// ML-DSA parameter set (FIPS 204).
#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum PqAlg {
    MlDsa44 = 44,
    MlDsa65 = 65,
    MlDsa87 = 87,
}

/// Commitment to an ML-DSA public key: `pk_hash = sha256(pk)`.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PqKeyRef {
    pub alg: PqAlg,
    pub pk_hash: BytesN<32>,
}

/// An ML-DSA signature together with the public key it verifies under.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PqSig {
    pub pk: Bytes,
    pub sig: Bytes,
}

/// WOTS one-time signature. `chains` is 67 chain values of 32 bytes, packed.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WotsSig {
    pub root_id: BytesN<16>,
    pub chains: Bytes,
}

/// A spending cap for one token. Caps are per token because raw amounts of
/// different tokens are not comparable.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SpendLimit {
    pub token: Address,
    pub per_period: i128,
    pub period_ledgers: u32,
}

/// `threshold: 0` with no members means recovery is off.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Guardians {
    pub members: Vec<Address>,
    pub threshold: u32,
    pub delay_ledgers: u32,
}

/// Everything committed when an account is armed.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArmParams {
    pub pq: PqKeyRef,
    pub breakglass_root: Option<BytesN<32>>,
    pub canaries: Vec<Address>,
    pub classical_sunset: Option<u32>,
    pub allowances: Vec<SpendLimit>,
    pub guardians: Guardians,
    pub min_hybrid_ledgers: u32,
}

/// The phase an account is born in. `Armed` deploys and commits in one
/// transaction.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
#[allow(clippy::large_enum_variant)] // a contract type can't be boxed
pub enum Genesis {
    Classical,
    Armed(ArmParams),
}

/// Constructor input.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InitConfig {
    pub classical: BytesN<32>,
    pub genesis: Genesis,
}

impl PqKeyRef {
    /// Does `pk` match this commitment, both in length and in hash?
    pub fn matches(&self, env: &Env, pk: &Bytes) -> bool {
        pk.len() == self.alg.pk_len() && env.crypto().sha256(pk).to_bytes() == self.pk_hash
    }
}

impl PqAlg {
    pub fn pk_len(self) -> u32 {
        match self {
            PqAlg::MlDsa44 => 1312,
            PqAlg::MlDsa65 => 1952,
            PqAlg::MlDsa87 => 2592,
        }
    }

    pub fn sig_len(self) -> u32 {
        match self {
            PqAlg::MlDsa44 => 2420,
            PqAlg::MlDsa65 => 3309,
            PqAlg::MlDsa87 => 4627,
        }
    }

    /// Verifies a signature whose lengths were already checked. Traps with
    /// `Error(Crypto, InvalidInput)` when the signature is not valid.
    pub fn verify(self, env: &Env, p: &PqSig, msg: &Bytes, ctx: &[u8]) {
        let c = env.crypto();
        let ctx = Bytes::from_slice(env, ctx);
        match self {
            PqAlg::MlDsa44 => c.ml_dsa_44_verify(&fixed(&p.pk), msg, &fixed(&p.sig), &ctx),
            PqAlg::MlDsa65 => c.ml_dsa_65_verify(&fixed(&p.pk), msg, &fixed(&p.sig), &ctx),
            PqAlg::MlDsa87 => c.ml_dsa_87_verify(&fixed(&p.pk), msg, &fixed(&p.sig), &ctx),
        }
    }
}

fn fixed<const N: usize>(b: &Bytes) -> BytesN<N> {
    b.clone().try_into().unwrap()
}
