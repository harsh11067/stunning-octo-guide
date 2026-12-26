# QuantaSwitch: idea

> Written before the code, and kept as it was. Open boxes here were settled later. What was built is in the [README](../../README.md), and what wasn't is in [LIMITS.md](../LIMITS.md).

> **Commit to post-quantum today. Switch in one ledger when Q-Day comes.**
>
> QuantaSwitch is a quantum-migration system for Stellar. It has four parts: a smart account that pre-commits to a post-quantum key, an on-chain **Quantum Canary** that trips automatically when Ed25519 is publicly broken, a **migration ceremony** that moves an account from Ed25519 → hybrid → ML-DSA without losing funds or history, and a **Quantum Exposure Radar** that measures how much of Stellar is still exposed.

---

## 0. The honest starting point (read this first)

The plain version of this idea — "an ML-DSA smart account with rotation and recovery" — is **already crowded in Full Orbit**. At least five visible entries touch it (Strongroom, Astral, AegisPQ, VEIL-30, mldsa-smart-account-demo). Two of them were checked directly:

| Competitor | What it already does | What it does **not** do |
|---|---|---|
| **Strongroom** | Passkey daily key with a 24h refilling allowance; ML-DSA-44 key authorizes anything above it; can freeze or replace the daily key; client-side encrypted PQ key | No guardians, no timelocks, no canary/kill-switch, no session keys, no asset migration, no hash-based fallback |
| **mldsa-smart-account-demo** | Unmodified OpenZeppelin smart account + ML-DSA-65 verifier contract; `key_data` = SHA-256 of the public key; a "hybrid rule" script | No recovery, no timelocks, no canary, no session keys, no policies |
| Astral, AegisPQ, VEIL-30 | Not checked directly (GitHub fetch limit). The research pass says AegisPQ has timelocked upgrades and per-vault opt-out via CAP-85. **Read these three repos before finalizing the pitch.** | — |

**Consequence:** the ML-DSA account is *table stakes*. QuantaSwitch wins only if the demo and README lead with what no competitor has:

1. **The Quantum Canary** — an on-chain tripwire, not a slide. It is a bounty contract holding funds behind an Ed25519 public key that *nobody* knows the secret for (a nothing-up-my-sleeve point from RFC 9380 hash-to-curve). A valid signature can only exist if Ed25519 is broken. The moment one lands, every subscribed account permanently refuses classical signatures.
2. **Armed mode (dormant pre-commitment)** — commit to your PQ key *now*, keep your normal UX, and let the switch happen automatically. This solves the "migration race" no one else addresses: after Q-Day, a classical key can't safely authorize its own migration.
3. **Crypto-agility with algorithm diversity** — a lattice key (ML-DSA) for daily use and a **hash-based one-time break-glass key** (WOTS, SHA-256 only) for recovery. If lattices ever fall to cryptanalysis, hashes still stand.
4. **Quantum-bounded session keys** — classical keys are allowed only as short-lived, capped delegations authorized by the PQ root. The maximum loss is a number the UI shows: *cap × lifetime*.
5. **The Quantum Exposure Radar + Index** — a per-address scanner anyone can use, plus a network-wide measurement of exposed and dormant value. Public trackers say exposed balances on Stellar are **not yet measured**. This would measure them.

---

## 1. The problem, stated precisely

### 1.1 Every Stellar address is a public key
A `G...` address *is* the Ed25519 public key in base32. On Bitcoin, a hashed address keeps the public key hidden until first spend. On Stellar, every account's key is public from creation, including dormant ones. SDF's own Quantum Preparedness Plan names this the core threat. Shor's algorithm derives the private key from the public key, and dormant accounts are exposed too.

### 1.2 The timeline is no longer abstract
- INRIA researchers (early 2026) estimated **1,193 logical qubits** to break 256-bit elliptic curves, a 44% reduction and fewer than RSA-3072 needs (cited in SDF's QPP).
- NIST guidance moved its danger-zone date to **2029+**, and Google set **2029** as its internal PQ-readiness deadline (QPP).
- Protocol 30 "Bell" shipped ML-DSA verification (CAP-87) to mainnet. The vote was Nov 23, 2026.
- SDF's plan: Stage 1 (2026) is contract accounts with ML-DSA. Stage 2 (2027) is a CAP adding PQ signers to classic accounts via `set_options`. Stage 3 deprecates Ed25519 "when the threat warrants". **No date is set.**

### 1.3 The four gaps nobody has closed
| Gap | Why it matters | Who addresses it today |
|---|---|---|
| **The migration race** | After a CRQC exists, an attacker can forge the classical signature that authorizes *your* migration and install *their* PQ key first. Migration must be committed **before** Q-Day. | Nobody on Stellar |
| **The trigger problem** | Ed25519 deprecation has no date. Accounts need a trustless, automatic signal, not a tweet. | Nobody (the canary concept exists in academic work, Sattath & Wyborski, arXiv 2303.06754, but has never been deployed and wired to accounts) |
| **Single-algorithm risk** | ML-DSA is young. A cryptanalytic break of lattices (remember the 2024 lattice-algorithm scare that was later retracted) would leave "PQ wallets" naked. | Nebula (an SCF project) uses XMSS hash-based keys but no lattice/hybrid ceremony |
| **Measurement** | You can't prioritize migration without knowing exposed and dormant value. SDF explicitly asks for community input on dormant accounts. | Not measured (public trackers state this) |

### 1.4 The constraints we must respect (and say out loud)
- Transaction **source and fee payer still sign with Ed25519**. Only the contract account's own authorization is post-quantum (Stellar docs). QuantaSwitch removes the user's need to hold any Ed25519 key by using a fee-sponsor relayer whose hot key only holds a tiny fee float.
- ML-DSA-65 public keys are **1952 bytes** and signatures **3309 bytes** (vs 32/64 for Ed25519).
- Simulating once does not run `__check_auth`, so ML-DSA cost is missing from the first simulation. Transactions must be **re-simulated with the signed entry**, or they fail with `INVOKE_HOST_FUNCTION_RESOURCE_LIMIT_EXCEEDED` (Stellar docs).
- Pairing-based ZK systems (BN254, BLS12-381) are **not** post-quantum (SDF QPP). QuantaSwitch therefore uses no SNARKs in its security path.

---

## 2. The insight

> **Quantum migration is a race you can only win by starting before the gun.**

Most "quantum-safe wallets" assume the user moves funds once to a new PQ account and that's it. Real users won't. They will keep their passkey or Ed25519 flow until something forces them. QuantaSwitch accepts that and splits migration into **commitment** (cheap, today, invisible) and **activation** (automatic, later, irreversible):

```
TODAY                                   Q-DAY (unknown)
  │                                          │
  ├─ Arm: commit H(pq_pubkey) on-chain       ├─ Canary trips (someone proves Ed25519 is broken)
  │   prove possession once                  │   or your sunset ledger passes
  │   keep daily UX unchanged                │   or you/your guardians hit panic
  │   classical spend capped                 │
  │                                          ▼
  │                              Account latches LOCKDOWN:
  │                              every classical path is dead,
  │                              only the pre-committed PQ key,
  │                              the hash-based break-glass key
  │                              and PQ guardians remain.
```

A quantum attacker who forges your Ed25519 key *after* you armed can, at most, spend the capped classical allowance until lockdown. They cannot re-key the account, because every admin action already requires the PQ key.

---

## 3. The product

### 3.1 Components

| # | Component | What it is | Tier |
|---|---|---|---|
| 1 | **`quanta-account`** | Soroban custom account: phase state machine (`Classical → Armed → Hybrid → PostQuantum`), lockdown overlay, ML-DSA-44/65/87 verification with pubkey-hash storage, guardians with timelock + veto, capped session keys, classical sunset ledger | P0 |
| 2 | **`quantum-canary`** | Bounty + tripwire contract. NUMS Ed25519 target key (RFC 9380). Claimant-bound messages so a trip can't be front-run. Optional P-256 variant for passkeys. A clearly labelled **demo canary** for live simulation | P0 |
| 3 | **`quanta-factory`** | Deterministic deployment (know your C-address before deploying), `account_created` events, adoption counter | P0 |
| 4 | **`@quantaswitch/sdk`** | TypeScript: key handling (`@noble/post-quantum`), auth-entry building and signing, re-simulation, ScVal encoding, typed errors | P0 |
| 5 | **`quanta` CLI** | Every ceremony step from the terminal. Judges can reproduce the whole story without the UI | P0 |
| 6 | **Sponsor relayer** | Fee payer so users never hold an Ed25519 key. Re-simulates after signing. Small float and rate limits | P0 |
| 7 | **Web app** | The "Cherenkov" interface (see `frontend.md`): Exposure hero, Genesis, Ceremony Console, Observatory, Red Room, Proof Ledger | P0 |
| 8 | **Break-glass (WOTS)** | Hash-based one-time recovery key verified with `sha256` host calls. Independent of lattices | P1 |
| 9 | **Q-Radar** | Per-address exposure scanner + **Migration Planner** (G-account → QuantaSwitch, blockers flagged) | P0 scanner / P1 planner |
| 10 | **Exposure Index** | Network-wide exposed/dormant value from SDF's Hubble dataset (BigQuery), published as a dated snapshot | P1 |
| 11 | **Watchtower** | Gap-aware event ingestion (never miss a `recovery_initiated`), permissionless canary sync for every account, TTL keeper against state archival, alerts | P1 |
| 12 | **Passkey-rooted PQ key** | WebAuthn PRF output → HKDF → 32-byte ML-DSA seed. No seed phrase on the happy path; your fingerprint unlocks a lattice key | P1 |
| 13 | **OZ Adapter Kit** | `mldsa-verifier` + `canary-policy` for any OpenZeppelin smart account, so existing accounts get the canary without migrating | P1 |
| 14 | **Lazarus RFC** | Design note for SDF's dormant-account discussion: seed-knowledge recovery with a hash-based (not pairing-based) proof system | P2 (document) |
| 15 | **Graduated canaries** | Smaller "early warning" puzzles per Sattath–Wyborski, plus a 2027 classic-account mode once the Stage 2 CAP lands | P2 |

### 3.2 The phases, in one table

| Phase | What signs everyday spends | What signs admin (keys, guardians, sessions) | Quantum attacker who forged Ed25519 can… |
|---|---|---|---|
| **Classical** | Ed25519 | Ed25519 | …take everything (this is every Stellar account today) |
| **Armed** | Ed25519 up to allowance, or session keys | Ed25519 **and** ML-DSA | …spend the allowance until lockdown. Cannot re-key |
| **Hybrid** | Ed25519 **and** ML-DSA (or capped session) | Ed25519 **and** ML-DSA | …nothing alone |
| **PostQuantum** | ML-DSA (or PQ-authorized capped session) | ML-DSA | …nothing. The Ed25519 key is deleted |
| **+ Lockdown** (overlay, any phase ≥ Armed) | ML-DSA only | ML-DSA only (break-glass and guardians still work) | …nothing |

Hybrid follows the "secure if either scheme holds" principle. A break of Ed25519 *or* of ML-DSA alone does not compromise the account.

### 3.3 The ceremony (what a user actually experiences)

1. **Scan** — paste your `G...` address. The hero animation decodes it into the 32-byte public key it literally is. You see your exposed value and last activity.
2. **Genesis** — touch your passkey. A lattice key crystallizes (ML-DSA-65 from a PRF-derived seed). Print the break-glass sheet: 24 words that encode a hash-based one-time key. Pick guardians (friends' QuantaSwitch accounts, a hardware G-key, an institution).
3. **Arm** — one transaction deploys your account via the factory, commits `H(pq_pubkey)` and proves possession with one ML-DSA signature. It subscribes to the canary and sets a classical sunset (default: Jan 1, 2030, matching the NIST deprecation horizon; your choice).
4. **Move** — the Migration Planner moves balances from the G-account into the C-account through each asset's SAC. Blockers (auth-required issuers, offers, LP shares, claimable balances) are listed with fixes.
5. **Live** — keep using it. Daily spends use your session key or the capped classical path. The Observatory shows canary health and the "quantum-at-risk" number.
6. **Switch** — whenever you choose (or automatically on trip/sunset): Hybrid, then PostQuantum. The classical key is deleted on-chain, and an old-key replay fails in front of you.

### 3.4 What makes the Quantum Canary trustworthy
- **No one knows the key.** The target point is `hash_to_curve("edwards25519_XMD:SHA-512_ELL2_RO_", DST="QUANTASWITCH-CANARY-V1", msg=<published string>)`. Anyone can recompute it. Its discrete log is unknown to everyone, including us.
- **No oracle, no admin.** Tripping requires one thing: a valid `ed25519_verify` over `"QSCANARY/v1" ‖ network_id ‖ canary_id ‖ claimant`. The host function decides, not a committee.
- **Front-running proof.** The signed message includes the claimant's address, so copying a pending trip gains nothing.
- **Incentivized.** Anyone can add to the bounty. The first party able to forge Ed25519 publicly gets paid for proving it, which is the moment the ecosystem most needs to know.
- **Honest limit:** a silent attacker may prefer to steal quietly and never trip it. That is why the canary is one of **four** triggers: canary, sunset ledger, owner panic and guardian panic. It is also why Hybrid/PostQuantum don't depend on the canary at all. Graduated canaries (P2) give earlier, cheaper warnings.

---

## 4. Who uses it and why (market fit)

| User | Pain | What QuantaSwitch gives them |
|---|---|---|
| **Enterprise treasuries and custodians** (SDF: "enterprise wallets are expected to move to quantum-safe signing in 2026 through Soroban contract accounts") | Board asks "are we quantum-ready?". CNSA 2.0 and DORA pressure | A documented ceremony, guardians, an audit trail of every phase change, an exposure report |
| **Wallets** (Freighter, Lobstr, xBull, Vibrant, passkey kits) | No wallet signs ML-DSA natively. Ecosystem trackers say no wallet or audited contract account offers PQ yet | SDK + OZ Adapter Kit + hosted canary/watchtower. Ship PQ without becoming crypto experts |
| **Long-term holders** | "Will my XLM survive a decade?" | Arm in 60 seconds, keep the UX, auto-switch |
| **Anchors and issuers** | Customer funds sit in exposed G-accounts | Radar shows their exposure. Planner moves treasury balances |
| **SDF and the ecosystem** | Dormant-account policy needs data. Ed25519 deprecation needs a trigger | Exposure Index, public canary, Lazarus RFC |

**Forward compatibility:** when the Stage 2 CAP adds PQ signers to classic accounts (2027), the ceremony engine gains an "in-place" mode: add a PQ signer via `set_options`, then set the master weight to 0. The address and history stay. The canary, radar, watchtower and guardians carry over unchanged. QuantaSwitch is the ceremony and the trigger, not just a contract.

### Business model (post-hackathon)
- **Open source:** contracts, SDK, CLI, canary (a public good, community-funded bounty).
- **Hosted:** watchtower + sponsor relayer as a service (per protected account per month), enterprise ceremonies with HSM-held ML-DSA keys (SDF's plan mentions HSM support for cloud deployments).
- **Funding path:** Stellar Community Fund Build Award (rounds recur about every six weeks).

---

## 5. Why this wins Full Orbit (rubric mapping)

| Rubric line (weight) | Evidence we hand the judges |
|---|---|
| **Working product (30)** | One command runs the full ceremony on testnet. Every phase change, every recovery, every canary trip and every *failed attack* has a transaction hash in `proof.json` and the Proof Ledger page |
| **Innovation (25)** | First deployed quantum canary wired into account authorization. Pre-commitment (Armed) solves the migration race. Lattice + hash algorithm diversity. A network exposure index no tracker has measured |
| **Market fit (25)** | Mirrors SDF's own QPP stage by stage (contract accounts now, classic signers 2027, a dormant-account question). Wallet SDK + OZ adapter means distribution through existing accounts |
| **Code quality (20)** | Phase invariants as property tests, ML-DSA interop vectors (noble ↔ host), fuzzed signature decoding, benchmarks per auth mode, every attack as a test and an on-chain failing tx |

### The 20-second pitch
"Every Stellar address *is* a public key. When quantum computers break Ed25519, accounts that haven't migrated can't migrate: the attacker signs the migration first. QuantaSwitch lets you commit to a post-quantum key today without changing how you use your wallet. When anyone on Earth publicly breaks Ed25519, our on-chain canary trips, and every QuantaSwitch account locks out classical signatures in the same ledger. Here it is on testnet."

---

## 6. What we will not claim
- Not "quantum-proof Stellar". Transaction envelopes and consensus remain Ed25519 until SDF's later stages.
- Not audited. Testnet only for the hackathon.
- The canary detects **public** breaks. It is not a guarantee against a silent adversary.
- The passkey PRF root is only as strong as the authenticator. The PRF itself is a symmetric (HMAC) construction, so it is not broken by Shor, but authenticator compromise is out of scope.
- ML-DSA is standardized (FIPS 204, 2024) but young. That is exactly why the hash-based break-glass exists.

---

## 7. Roadmap beyond the hackathon
1. **Q1 2027:** audit `quanta-account` + `quantum-canary`. Mainnet canary with a community bounty. Wallet SDK integrations.
2. **When the Stage 2 CAP lands:** in-place classic-account ceremony.
3. **Graduated canaries:** smaller puzzles that a *smaller* quantum computer can solve first, for early warning (Sattath–Wyborski).
4. **FN-DSA (Falcon)** once finalized and added to Soroban, as a third algorithm family option.
5. **Lazarus:** contribute a seed-knowledge recovery design (hash-based proofs, e.g. STARK-style) to SDF's dormant-account discussion.
6. **HSM ceremonies** for custodians.

---

## References
- Stellar docs — ML-DSA account example (sizes, host function, context, re-simulation, Ed25519 caveat): https://developers.stellar.org/docs/build/smart-contracts/example-contracts/ml-dsa-account
- Stellar — Protocol 30 "Bell" upgrade guide (CAP-84/87/88, dates): https://stellar.org/blog/developers/bell-protocol-30-upgrade-guide
- SDF — Quantum Preparedness Plan: https://stellar.org/blog/foundation-news/introducing-the-quantum-preparedness-plan
- Sattath & Wyborski — Signature lifting / quantum canaries: https://arxiv.org/abs/2303.06754
- Strongroom: https://github.com/Redoxwork/strongroom
- mldsa-smart-account-demo: https://github.com/brunomlr/mldsa-smart-account-demo
- Nebula (XMSS wallet, SCF): https://communityfund.stellar.org/submissions/recuRA0YWV9ZKYey7
- DefiLlama quantum readiness — Stellar: https://defillama.com/quantum-readiness/stellar
- NIST FIPS 204 (ML-DSA): https://csrc.nist.gov/pubs/fips/204/final
- RFC 9380 (hash-to-curve): https://www.rfc-editor.org/rfc/rfc9380
- OpenZeppelin Stellar smart accounts: https://docs.openzeppelin.com/stellar-contracts/accounts/smart-account
