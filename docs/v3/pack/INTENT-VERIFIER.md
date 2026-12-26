# QuantaSwitch v3 — INTENT-VERIFIER.md

## The two-stack rule

> A high-value authorization needs two programs, written differently and shipped differently, to independently agree on what it means.

Bybit, Radiant, WazirX and DMM had multisigs and hardware wallets. Every signer trusted **one decoder**: the same web UI. A second signer that reads the same lie adds nothing. The fix is a second **decoder**, not a second signature.

---

## 1. Requirements

| R | Requirement | Why |
|---|---|---|
| V1 | Different language and codebase from the main app (Rust vs TypeScript) | One compromise shouldn't reach both |
| V2 | Different distribution channel (a signed binary via GitHub Releases + reproducible build, later mobile stores), different dependency set, no npm | npm chalk/debug, Ledger Connect Kit |
| V3 | Input is **raw XDR only** (auth entry + transaction envelope), never pre-decoded JSON from the app | The app can't pre-chew the lie |
| V4 | Two independent decoders must agree: `stellar-xdr` (Rust) + a minimal hand-written decoder for the QuantaSwitch subset | Decoder diversity against verifier poisoning (FT3) |
| V5 | Labels come **only** from chain state: the account's committed address book (A6), SAC asset identity (code + issuer), the release registry. Never from remote metadata | Poisoned metadata labels |
| V6 | State reads from ≥ 2 independent RPC operators; they must agree on latest ledger hash and the entries read | KelpDAO-style data-plane lies (FT7) |
| V7 | It re-derives `signature_payload` from the XDR itself and signs **that** with its own ML-DSA-65 key | The co-signature binds exactly what was decoded |
| V8 | It **can never authorize alone**. The account requires it *in addition to* owner signatures | A compromised verifier degrades to v2, never below |
| V9 | It verifies the main app's served bundle hash against the release registry (A12) and shows a warning on mismatch | Bybit's injected JS |
| V10 | It re-verifies every ML-DSA signature in the entry with a second implementation | PQ implementation bugs (FT8) |

---

## 2. Protocol

```
Main app (TS)                         Verifier (Rust)                              Chain
─────────────                         ───────────────                              ─────
build tx, simulate (record mode)
owner signs auth entry (v2 envelope)
export: { tx_xdr, auth_entry_xdr, bundle_hash }
     ── QR / file / deep link / USB ──►
                                      decode A (stellar-xdr) + decode B (own)
                                      require A == B
                                      fetch state from RPC#1, RPC#2; require agreement
                                      classify: flags = NEW_DEST | CODE_CHANGE | ADMIN |
                                                APPROVE | ABOVE_BUDGET | EBX_BOUNDS | BAD_RATE
                                      render (plain language, deltas first)
                                      for flagged items: user types last 4 chars of
                                        the destination / new hash
                                      payload = sha256(HashIdPreimage(...)) recomputed
                                      sig_v = ML-DSA-65.sign(verifier_sk,
                                              "QS3-VERIFY" ‖ payload ‖ flags ‖ expires_at)
     ◄── sig_v (QR / file) ──
attach sig_v as QuantaSig v3 component  ─────────────────────────────────────────►  __check_auth:
                                                                                    flags(ctx) ⊆ flags signed?
                                                                                    verifier pk hash matches?
                                                                                    lifetime ≤ 300 s?
                                                                                    ml_dsa_65_verify ✓
```

### Contract side
```rust
struct VerifierCfg { pk_hash: BytesN<32>, alg: PqAlg, required_for: u32 /*flag mask*/, max_lifetime_secs: u64 }
// QuantaSigV3 = QuantaSigV2 + Option<VerifierSig { pk: Bytes, sig: Bytes, flags: u32, expires_at: u64 }>
```
`__check_auth` computes the flags of the contexts itself (it sees the same tree). If `flags & required_for ≠ 0`, a valid verifier signature whose `flags` ⊇ the computed flags must be present. The verifier must have *seen and declared* every flag the contract sees.

Changing the verifier key is a loosening change (delayed, ladder-governed). Losing the verifier means the guardian/break-glass path can replace it after the delay.

---

## 3. Display rules (the human part)

1. **Deltas first.** "You give at most 100 USDC. You receive at least 98 EURC." (EBX bounds, or the transfer amount.)
2. **Flags as words in a box**, never colors alone: `NEW DESTINATION — never paid before`, `CODE CHANGE — this changes the program your account runs`, `ADMIN — this changes who controls your account`.
3. **Addresses** shown as first 6 + last 6 characters, with the full address on demand. A lookalike warning is shown if it resembles a known destination (A6 rule).
4. **Friction where it matters:** typing the last 4 characters for flagged items. No friction for unflagged items under budget (the verifier isn't even required for those).
5. **Never** shows anything the app sent as text. Everything is decoded from XDR.

---

## 4. Automated deployments (no human)

Exchange hot wallets and agents have no human at the second screen. The verifier then runs as a **policy engine** on separate infrastructure (a different cloud account, region and team; its own key in an HSM). It applies the same decoding plus a written policy (e.g. "no CODE_CHANGE ever; NEW_DEST only from the treasury allowlist"). That's weaker than a human, but still an independent decoder with its own key, which is what Bitget and Binance lacked. A1 (on-chain policy) remains the hard backstop.

---

## 5. Threats to the verifier

| Threat | Mitigation |
|---|---|
| Verifier binary trojaned | Reproducible build (SEP-58-style), ML-DSA release attestations by multiple maintainers, hash shown in the main app *and* checked against the registry |
| Same developer laptop builds both stacks | Separate maintainers/CI for the verifier; signed commits; release needs 2 maintainers |
| Decoder bug | Two decoders must agree; fuzzed differential testing between them |
| User rubber-stamps | Only flagged items reach the verifier; typing the 4 characters; plain words |
| Verifier device stolen | It can't authorize alone; key rotation via a delayed change; optional PIN |
| Verifier and main app on the same compromised phone | Recommended setup: verifier on a different device (laptop CLI or second phone). Documented as the strong mode |

---

## 6. Hackathon scope (minimal verifier)
- `qs-verify` Rust CLI: `qs-verify inspect <file|QR text>` prints the decoded tree, flags and bounds; `qs-verify sign` produces `sig_v`.
- One decoder (`stellar-xdr`) + RPC agreement on 2 public testnet RPCs. The second decoder is roadmap.
- Contract: `VerifierCfg`, flag computation, verification. Tests and the Bybit replay (`REPLAY-LAB.md` #3).
