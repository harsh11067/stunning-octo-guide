# The ideas, from first principles

Everything you need to understand to build, defend and pitch QuantaSwitch. Read it in order the first time. Each section ends with **"Say it to a judge"**, a one-line version you can use in the demo or Q&A.

---

## Part 1 — Why quantum computers break Stellar accounts

### 1.1 What a signature scheme rests on
Ed25519 is a Schnorr-style signature on the twisted Edwards curve edwards25519. Your secret is a scalar `a`, and your public key is the point `A = a·B` (B is a fixed base point). Security rests on the **elliptic-curve discrete log problem (ECDLP)**: given `A` and `B`, finding `a` is infeasible for classical computers (best attack ≈ 2¹²⁸ work).

### 1.2 What Shor's algorithm does
Shor's algorithm solves discrete logs (and factoring) in **polynomial time** on a large, error-corrected quantum computer. It doesn't "guess faster". It turns the problem into period-finding, which a quantum Fourier transform does efficiently. Given `A`, a cryptographically relevant quantum computer (CRQC) recovers `a`.

- Resource estimates keep falling. SDF's Quantum Preparedness Plan cites INRIA (early 2026): **1,193 logical qubits** for 256-bit curves, 44% below prior estimates and fewer than RSA-3072 needs.
- *Logical* qubits are error-corrected. Each needs hundreds to thousands of physical qubits, so the hardware gap is still large. But the trend is one-directional.

### 1.3 Grover vs Shor (don't mix them up)
- **Shor** breaks public-key crypto based on discrete logs/factoring: Ed25519, ECDSA, secp256r1 (passkeys), RSA, BN254/BLS12-381 pairings.
- **Grover** gives only a square-root speedup on brute-force search. It halves the security bits of **hashes and symmetric ciphers**: SHA-256 preimage goes from 2²⁵⁶ to ~2¹²⁸, still safe. That's why hash-based signatures and HMAC-based things (the passkey PRF) survive.

### 1.4 Why Stellar is especially exposed
On Stellar a `G...` address **is** the Ed25519 public key (base32 + version byte + checksum). Every account's key is public from creation, including dormant ones. SDF's plan says exactly this.

### 1.5 "Harvest now, forge later"?
For *encryption*, attackers record ciphertext now and decrypt later. For *signatures*, there's no harvest: the risk starts the day a CRQC exists. But migration takes years, and accounts that haven't migrated by then can't migrate safely (Part 4). So the deadline is "before Q-Day", not "at Q-Day".

> **Say it to a judge:** "Your Stellar address is your public key. Shor's algorithm turns a public key into a private key. So every un-migrated account is a timed lock."

---

## Part 2 — ML-DSA, the lattice signature we use

### 2.1 What it is
ML-DSA (Module-Lattice Digital Signature Algorithm) is **NIST FIPS 204** (finalized Aug 2024), standardized from CRYSTALS-Dilithium. Its security rests on two lattice problems believed hard even for quantum computers:
- **Module-LWE** (Learning With Errors): given `A` and `t = A·s₁ + s₂` with small secret vectors `s₁, s₂`, recover them.
- **Module-SIS** (Short Integer Solution): find a short nonzero `z` with `A·z = 0`.
No quantum algorithm is known to solve these efficiently.

### 2.2 How signing works (intuition)
It's a "Fiat–Shamir with aborts" scheme:
1. Pick a random short masking vector `y`. Compute `w = A·y` and take its high bits `w₁`.
2. Challenge `c = H(message, w₁)`, a sparse polynomial with a few ±1 coefficients.
3. Response `z = y + c·s₁`.
4. **Abort and retry** if `z` (or hints) would leak information about `s₁`, i.e. if it's too big. That rejection sampling is what makes signatures safe to publish.
5. The verifier checks `z` is short and that `H(message, HighBits(A·z − c·t)) == c`.

### 2.3 Parameter sets and sizes

| Set | NIST category | Public key | Signature |
|---|---|---|---|
| ML-DSA-44 | 2 | 1312 B | 2420 B |
| **ML-DSA-65** (our default) | 3 | **1952 B** | **3309 B** |
| ML-DSA-87 | 5 | 2592 B | 4627 B |
| Ed25519 (for contrast) | — | 32 B | 64 B |

Soroban (Protocol 30, CAP-87) has host functions for all three: `verify_sig_ml_dsa_44/65/87`, exposed in soroban-sdk ≥ 30 as `env.crypto().ml_dsa_65_verify(&pk, &msg, &sig, &ctx)`. Verification **traps on failure** (`Error(Crypto, InvalidInput)`).

### 2.4 Context strings, pure vs pre-hash
- FIPS 204 lets signer and verifier agree on a **context string** (0–255 bytes). Mismatched contexts fail. Stellar's example uses an empty context. Other wallets use strings like `nido-mldsa-v1`. We use `quantaswitch-v1`.
- We sign **pure ML-DSA** over the raw 32-byte Soroban signature payload (not HashML-DSA). Hedged (randomized) and deterministic signing both verify.

### 2.5 Libraries
- JS/TS: `@noble/post-quantum` (`ml_dsa65.keygen(seed)`, `.sign(...)`, `.verify(...)`). Keygen is **deterministic from a 32-byte seed**, which is what lets us derive the key from a passkey.
- Rust (tests only): `ml-dsa` crate. Others: Python `cryptography` ≥ 48, Go `circl`, Java Bouncy Castle / JDK 24+.

> **Say it to a judge:** "ML-DSA is NIST's standard lattice signature. Soroban verifies it natively since Protocol 30. The catch is size: 5 KB per signature with the key. We designed storage and fees around that."

---

## Part 3 — How a Soroban custom account authorizes things

### 3.1 The auth model
When a contract calls `addr.require_auth()`, the host looks for a `SorobanAuthorizationEntry` for `addr` that covers this invocation. If `addr` is a **contract** (a `C...` address), the host calls that contract's `__check_auth(signature_payload, signature, auth_contexts)`.

- `signature_payload` = `sha256(HashIdPreimage::SorobanAuthorization { network_id, nonce, signature_expiration_ledger, invocation })`. It binds **which network, which nonce, until when, and the entire call tree**.
- `signature` = whatever type your contract declares (ours: `QuantaSig` enum).
- `auth_contexts` = the list of contract calls being authorized (contract, function name, args). This is how we tell **Admin** (calls to ourselves) from **Spend** (a token transfer).

### 3.2 Nonces and replay
The host tracks a per-address nonce for auth entries and rejects reuse. Entries also expire at `signature_expiration_ledger`. That's why a replayed old signature fails, without any code in our contract.

### 3.3 The simulation gotcha (important for ML-DSA)
Simulation in "record" mode builds the auth entries but **does not run `__check_auth`**, so the first simulation doesn't include ML-DSA cost. If you submit with those numbers, you get `INVOKE_HOST_FUNCTION_RESOURCE_LIMIT_EXCEEDED`. Fix: sign, then **simulate again with the signed entry**, then submit. Our SDK always does this.

### 3.4 Storage types and archival
- **Instance** storage lives with the contract instance (good for config read every time).
- **Persistent** storage is per key with its own TTL (good for sessions, recovery requests).
- **Temporary** storage expires for good (not used for anything security-critical).
- Entries have a **TTL**. When it runs out, persistent/instance data is *archived* and must be restored (with a fee) before use. A "set and forget" security account must keep its TTL alive. Our account extends on use, and the watchtower extends dormant ones.

### 3.5 Who pays fees
Every transaction has a **source account** (a G-address) that signs the envelope with Ed25519 and pays fees. Contract accounts can't be the tx source. So "fully post-quantum" on Stellar today means: the **user's** authorization is PQ, and a separate fee payer (our sponsor relayer) signs the envelope. If that fee key is ever forged, the attacker gets the fee float, not your funds.

> **Say it to a judge:** "Soroban lets an account be a contract. Our `__check_auth` reads the phase, figures out whether you're spending or changing keys, and demands the right signatures for that combination."

---

## Part 4 — The migration race (the core idea)

Imagine Q-Day arrives and you haven't migrated. You try to call `set_pq_key(my_new_pq_key)` on your account, authorized by your Ed25519 key. The attacker, who can now forge your Ed25519 key, submits `set_pq_key(attacker_pq_key)` first, or simply drains you. **Your classical key can no longer prove it's you.**

Therefore:
1. The PQ key must be **committed before Q-Day**, while Ed25519 is still trustworthy (**Arm**).
2. After arming, any change of keys must require the **PQ key** (so a forged Ed25519 can't undo the commitment).
3. Something must flip the account into "classical is dead" mode: **canary, sunset, panic**.
4. Everything the classical key can still do (daily spends) must be **bounded** (allowance, sessions).

**Proof of possession (PoP):** when arming, we verify one ML-DSA signature from the new key. Without it, a typo or a malicious UI could commit a key nobody controls, and the account would lock forever at lockdown.

**Why store only the hash:** `sha256(pk)` is 32 bytes. The 1952-byte pk comes with each PQ signature, and the contract checks the hash. Hashes are quantum-safe (Grover → 128-bit), so committing a hash today is enough.

> **Say it to a judge:** "After Q-Day, your old key can't safely authorize your own migration, because the attacker can sign it too. So we commit the new key now and let the switch happen later, automatically."

---

## Part 5 — The Quantum Canary

### 5.1 The concept
A *canary* is a public, incentivized test that something has broken. Sattath & Wyborski (arXiv 2303.06754) proposed quantum canaries for cryptocurrencies: a bounty for solving a puzzle only a quantum computer can solve, whose solution warns the network.

### 5.2 Our construction
1. Take a public string, e.g. `"QuantaSwitch canary v1 — Stellar Full Orbit 2026 — nobody knows this key"`.
2. Map it to a curve point with **RFC 9380 hash-to-curve** (`edwards25519_XMD:SHA-512_ELL2_RO_`). The output is a valid point whose discrete log **no one knows**, because it came out of a hash function. This is called a **nothing-up-my-sleeve (NUMS)** point.
3. Use that point as an Ed25519 public key. Lock a bounty behind it.
4. `trip(claimant, sig)` pays out iff `ed25519_verify(NUMS_pk, "QSCANARY/v1" ‖ network ‖ canary ‖ claimant, sig)` succeeds.
5. Producing that signature requires the secret scalar of a NUMS point, i.e. solving ECDLP. If it happens, Ed25519 is broken *in public*.

### 5.3 Why bind the claimant
If the message were fixed, anyone watching the mempool could copy a pending trip signature and submit it with their own address first. Putting the claimant in the message means the signature only works for the person who made it.

### 5.4 Why "no admin" matters
If an admin could trip the canary, the admin could lock every account. If an admin could pause it, a quantum attacker could bribe or impersonate the admin. Immutability makes the canary a pure function of math.

### 5.5 The limit (say it before a judge does)
A rational quantum attacker might never trip it and quietly steal instead. Answers: (a) the first party to build a CRQC may well be a lab that wants credit, (b) the bounty pays for publicity, (c) we have three other triggers (sunset, owner panic, guardian panic), (d) Hybrid and PostQuantum accounts don't rely on the canary at all. Graduated canaries (smaller puzzles that a smaller quantum machine can solve first) give earlier warning. They're on the roadmap.

> **Say it to a judge:** "The canary is a bounty locked to a key nobody on Earth knows. The only way to claim it is to break Ed25519. When someone does, every QuantaSwitch account stops trusting Ed25519 in the same ledger."

---

## Part 6 — Hash-based signatures and the break-glass key

### 6.1 Lamport one-time signatures (the simplest)
- Secret: 256 pairs of random 32-byte values. Public: their hashes.
- To sign a 256-bit message, reveal one value from each pair, chosen by the message's bits.
- The verifier hashes the revealed values and compares. Security = hash preimage resistance, which only Grover touches.
- **One-time:** signing two messages reveals too much.

### 6.2 Winternitz (WOTS): smaller signatures
Instead of one hash per bit, use **hash chains**. Split the message into base-w digits (w = 16 → 64 digits for 256 bits) plus a small **checksum** (3 digits) that stops an attacker from moving chains "forward". The secret is 67 chain starts. The signature for digit d is the chain value after d steps. The verifier continues each chain to its end (15 − d more steps) and compares with the public key. Signature: 67 × 32 = 2144 bytes. Verification: ≤ 1005 hashes. Soroban has a native `sha256` host function, so this verifies on-chain.

### 6.3 Why we want it
Algorithm diversity. ML-DSA's security rests on lattice assumptions, and WOTS's rests only on SHA-256. These are independent bets. If a cryptanalytic surprise hits lattices, the break-glass key still recovers the account. Nebula (an SCF project) built a whole wallet on XMSS (a many-time scheme built from WOTS + Merkle trees, RFC 8391). We use the one-time core purely as an emergency key.

### 6.4 Making it one-time *structurally*
`breakglass_rotate` must install a **new** root in the same call, so the old sheet can never sign again. That makes reuse impossible, not just discouraged.

> **Say it to a judge:** "Daily keys are lattice-based. The emergency key is hash-based. Two independent kinds of math. A break in one doesn't open the vault."

---

## Part 7 — Passkeys, PRF and deriving a PQ key from your fingerprint

- A passkey is a WebAuthn credential (usually P-256). P-256 *signatures* are quantum-vulnerable, so we don't use them as the PQ root.
- The **PRF extension** (WebAuthn Level 3, based on CTAP2 `hmac-secret`) lets a site ask the authenticator for `HMAC(credential_secret, salt)`. That is a symmetric construction, so Shor doesn't apply.
- We compute `seed = HKDF-SHA256(prf_output, salt = "quantaswitch", info = "ml-dsa-65/v1")`, then `ml_dsa65.keygen(seed)`. The same passkey on any device with the same synced credential regenerates the same ML-DSA key. No seed phrase on the happy path.
- Fallbacks: if PRF is unsupported, encrypt the seed with a password (Argon2id). Always offer an exportable 24-word backup of the ML-DSA seed (shown once) plus the separate break-glass sheet.
- Honest limit: the root is as strong as the authenticator and its sync provider.

> **Say it to a judge:** "Your fingerprint unlocks a post-quantum key that never existed as a seed phrase. The passkey gives us a symmetric secret, and that part isn't Shor-breakable."

---

## Part 8 — Guardians, timelocks and vetoes (social recovery done right)

- **Guardians** are addresses (friends, a hardware key, an institution, or other QuantaSwitch accounts, which makes them PQ guardians). A threshold M-of-N must `require_auth()` to start a recovery.
- **Timelock:** the new key takes effect only after `delay_ledgers` (e.g. ~3 days). This turns "guardians collude" into "guardians collude *and* the owner doesn't notice for 3 days".
- **Veto:** the owner cancels with the current PQ key or the break-glass key. Not with Ed25519, because a forged Ed25519 could otherwise veto a legitimate recovery forever.
- **Watchtower:** someone has to notice. The watchtower alerts on `recovery_initiated` and is built to never miss it (Part 10).

> **Say it to a judge:** "Guardians can rescue you, but only slowly and in public. You get a veto window, and the watchtower is built to never miss the alarm."

---

## Part 9 — Session keys and "quantum-at-risk"

A session key is an Ed25519 or ML-DSA key with a cap per token and period and an expiry, authorized by the account's Admin path (so, by the PQ key). If a CRQC forges it, the damage is bounded:

```
quantum_at_risk = remaining classical allowance
                + Σ over live classical sessions: cap_per_period × periods remaining before expiry
```

Under lockdown, Ed25519 sessions stop working automatically; ML-DSA sessions continue. This number is first-class in the UI: users see exactly what a quantum attacker could take today.

---

## Part 10 — Events, retention gaps and why the watchtower is honest

- Stellar RPC keeps events for a retention window (stock default 120,960 ledgers ≈ 7 days on testnet). `getHealth` reports `oldestLedger`/`latestLedger`. RPC **rejects** a `getEvents` start older than the window, so the risk is apps that silently clamp their cursor or stop paging early.
- For QuantaSwitch, missing a `recovery_initiated` event means missing the veto window. So the watchtower (a) checks `getHealth` before paging and raises **GAP** instead of clamping, (b) pages to `latestLedger`, never "until N empty pages", and (c) **re-reads account state** (`getLedgerEntries`) so a pending recovery is visible even if the event was missed.
- SDF's own "Reconciling Stellar Events" post (Nov 2025) documents a period where some events were omitted (a state-archival bug fixed in Core v24.1.0). Event streams are not a source of truth. State is.

---

## Part 11 — Things that are NOT post-quantum (know these cold)

| Thing | PQ? | Why |
|---|---|---|
| Ed25519, ECDSA secp256k1, secp256r1 (passkey signatures) | ❌ | Shor |
| BN254 / BLS12-381 pairings → Groth16, PLONK/UltraHonk (KZG) | ❌ | Shor on pairing groups. SDF's QPP flags this explicitly |
| SHA-256, SHA-512, HMAC, HKDF, AES-256 | ✅ (halved by Grover, still ≥128-bit) | No algebraic structure for Shor |
| ML-DSA, ML-KEM, FN-DSA (Falcon) | ✅ (believed) | Lattice problems |
| SLH-DSA, XMSS, WOTS, Lamport | ✅ | Hash-only assumptions |
| STARKs (hash-based) | ✅ (believed) | Hash-based commitments |
| Stellar tx envelopes and SCP consensus today | ❌ | Ed25519 until SDF's later stages |

This is why QuantaSwitch uses **no SNARKs** in its security path, and why the Lazarus RFC (dormant-account recovery by proving knowledge of the original seed) must use a hash-based proof system, not Groth16/UltraHonk.

---

## Part 12 — The Stellar quantum roadmap (so you can position the product)

From SDF's Quantum Preparedness Plan:
- **Stage 1 (2026):** PQ verification as Soroban host functions. Enterprise wallets migrate to PQ **contract accounts**. ← QuantaSwitch lives here.
- **Stage 2 (2027):** a CAP adds quantum-safe signer types to **classic accounts** via `set_options`: no new address, no balance migration. ← QuantaSwitch's planner gains an in-place mode. The canary/radar/watchtower/guardians carry over.
- **Stage 3 (timing set by threat):** Ed25519 stops being accepted for new authorizations. No date. ← The canary is a trustless input to exactly this decision.
- **Open question: dormant accounts.** Recovery mechanism (e.g. seed-based proofs) vs permanent lockout. SDF wants community input. ← Radar's dormant-exposure metric + Lazarus RFC.
- Protocol 30 "Bell" (CAP-84 muxed contract addresses, CAP-87 ML-DSA, CAP-88 millisecond close times). Testnet vote Nov 3, mainnet vote Nov 23, 2026.

---

## Part 13 — Glossary

- **CRQC** — cryptographically relevant quantum computer.
- **Q-Day** — the day a CRQC can break deployed public-key crypto.
- **NUMS** — nothing-up-my-sleeve: a constant derived transparently so no one can have a trapdoor.
- **PoP** — proof of possession: a signature proving you hold the private key for a public key you register.
- **Hybrid** — requiring both a classical and a PQ signature; secure if either holds.
- **Sunset ledger** — the ledger after which the account refuses classical signatures, chosen by the user.
- **Lockdown** — the overlay state where all classical paths are dead.
- **Break-glass** — an offline, one-time, hash-based key for emergencies.
- **Quantum-at-risk** — the maximum a quantum attacker could take from an account right now.
- **SAC** — Stellar Asset Contract: the Soroban interface to classic assets (XLM, USDC).
- **TTL / archival** — Soroban state expiry and restoration.

---

## Part 14 — Q&A drill (practise these out loud)

1. **"Isn't this just another ML-DSA wallet?"** — No. The account is the delivery vehicle. The canary, pre-commitment, break-glass and exposure index are the product. Point to the competitor table in `idea.md`.
2. **"The fee payer is still Ed25519, so what's the point?"** — Forging it steals the fee float, not your funds. Your account's authorization is PQ. Full envelope PQ is SDF's Stage 2/3.
3. **"What if nobody ever trips the canary?"** — Then sunset, panic and Hybrid protect you. The canary is the *fastest* trigger, not the only one.
4. **"Can you trip it yourselves?"** — Only by breaking Ed25519. Run `npm run verify:nums` and see that the key comes from a public string through RFC 9380.
5. **"Why not just go PostQuantum immediately?"** — You can. Armed exists because most users won't accept 5 KB signatures and new UX today. We meet them where they are and remove the race.
6. **"What does ML-DSA cost on-chain?"** — Show `BENCHMARKS.md` (measured CPU, memory and fee per auth mode).
7. **"What if ML-DSA breaks?"** — Hybrid accounts still need Ed25519 too, and the break-glass is SHA-256-only.
8. **"Is the passkey quantum-safe?"** — Its signatures aren't. We only use its PRF (an HMAC), which is symmetric.
9. **"Why should a wallet integrate this?"** — SDK + OZ adapter, hosted watchtower, and SDF's plan says enterprise wallets move to PQ contract accounts in 2026.
10. **"What happens to dormant G-accounts?"** — We can't save keys that never armed. Radar measures how much is at stake, and the Lazarus RFC proposes a hash-based seed-proof recovery for SDF's dormant-account discussion.

---

## Further reading
- Stellar ML-DSA account example: https://developers.stellar.org/docs/build/smart-contracts/example-contracts/ml-dsa-account
- Protocol 30 upgrade guide: https://stellar.org/blog/developers/bell-protocol-30-upgrade-guide
- SDF Quantum Preparedness Plan: https://stellar.org/blog/foundation-news/introducing-the-quantum-preparedness-plan
- FIPS 204: https://csrc.nist.gov/pubs/fips/204/final
- RFC 9380 (hash-to-curve): https://www.rfc-editor.org/rfc/rfc9380
- RFC 8391 (XMSS / WOTS+): https://www.rfc-editor.org/rfc/rfc8391
- Quantum canaries (Sattath & Wyborski): https://arxiv.org/abs/2303.06754
- Soroban authorization: https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization
- OZ smart accounts: https://docs.openzeppelin.com/stellar-contracts/accounts/smart-account
- `@noble/post-quantum`: https://github.com/paulmillr/noble-post-quantum
