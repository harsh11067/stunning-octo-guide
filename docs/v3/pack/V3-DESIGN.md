# QuantaSwitch v3 — V3-DESIGN.md

## Authority Integrity: the contract decides what a signature is allowed to mean

> v1: survive quantum computers. v2: survive stolen keys. **v3: survive a lying screen, a lying server, a lying RPC, a lying agent, and a person under pressure.**

The 2024–2026 evidence (`THREAT-INTEL.md`) says the decisive control must not live in a screen or a server. Both get compromised. It must live where neither can reach: the account's `__check_auth` and the account's own execution. Soroban is unusually well suited to this:

1. **Signatures commit to a structured invocation tree** (`SorobanAuthorizedInvocation`), not opaque calldata. The account sees *exactly* which contract, function and arguments it's authorizing.
2. **Contracts can't move the account's tokens without the account's authorization.** No standing allowances are required for anything.
3. **No reentrancy into the same contract by default.** An account can call out and check results without the callee calling back in.
4. **`authorize_as_current_contract`** lets the account pre-authorize *exactly* the sub-invocations it intends, and nothing else.

v3 turns these four properties into twelve defenses.

---

## 1. The twelve defenses

| ID | Defense | Closes | Novelty | Tier |
|---|---|---|---|---|
| **A1** | **Effect-Bound Authorization (EBA):** on-chain policy over auth contexts (function allowlist, destination classes, global velocity, approve ban, upgrade/admin ban) | F1, F3, F9, F12 | Risk control moved from server to consensus | Hackathon |
| **A2** | **Effect-Bound Execution (EBX):** account-enforced post-conditions on balance deltas, checked at execution | F1, FT4, FT5, FT7 | Signatures bind *outcomes*, not just calls; defeats simulation evasion | Hackathon (stretch) |
| **A3** | **Two-Stack Intent Verifier:** a separately built Rust verifier must co-sign (ML-DSA) flagged authorizations after decoding raw XDR itself | F1, F8, FT3 | Decoder diversity + on-chain labels | Hackathon (minimal) |
| **A4** | **Self-tripping breaker:** the contract freezes itself on abnormal outflow, new-destination bursts or tripwire use | F6, FT12 | Machine-speed response *inside* the account | Hackathon |
| **A5** | **Honey keys:** committed (unlisted) session keys with a bait budget, planted in engineer, CI and relayer environments; first use succeeds and freezes the account in the same call | F2 | Canary tokens whose on-chain response attackers can't detect | Hackathon |
| **A6** | **Destination integrity:** on-chain address book, first-time-destination delay, lookalike blocker | F10 | Pinning grounded in the USENIX 2025 measurement | Hackathon |
| **A7** | **Signature lifetime rule:** short contract-enforced lifetimes + epochs (from v2) | F4 | Pre-signed authority dies by default | Hackathon (mostly v2) |
| **A8** | **Agent Mandates:** AI agents get mandates, not keys | FT1 | Purpose-bound on-chain delegation for agent payments | Roadmap (spec now) |
| **A9** | **Recovery Probation + Haven Landing + challenge-bound guardian approvals** | FT2 | Social recovery that deepfakes can't cash out | Roadmap |
| **A10** | **Use-time executable verification** for delegates (guardians, council, verifier contracts) | FT6 | Closes CAP-71 + CAP-85 drift | Roadmap |
| **A11** | **Coercion resistance:** wealth unlinkability, provable inability, duress credential | F11, FT10 | Honest, bounded | Roadmap |
| **A12** | **Integrity of the stack itself:** frontend Release Guard, multi-RPC truth, entropy assurance + cohort tripwire, PQ hardening, fail-closed storage | F7, F8, FT7–9, FT11, FT13 | One discipline across all layers | Roadmap (parts now) |

---

## 2. A1: Effect-Bound Authorization (EBA)

**Idea:** a compromised server, UI or signing service can only produce authorizations the *contract* accepts. Bitget's forged risk fields and BigONE's tampered risk logic become irrelevant, because risk control is evaluated by consensus.

```rust
struct Policy {
    fn_rules: Map<(Address, Symbol), FnRule>,   // allowlisted contract functions and per-call bounds
    dest: Map<Address, DestClass>,              // Pinned | Haven | Known(since) | (absent = New)
    velocity: Map<Address /*asset*/, Window>,   // GLOBAL per-asset window, not per destination
    deny_approve: bool,                         // default true
    approve_rules: Map<(Address,Address), ApproveRule>, // (token, spender) exceptions: amount ≤, expiry ≤ N ledgers
    max_lifetime: Map<Class, u64>,              // A7
    require_verifier: Vec<Flag>,                // A3 flags
    breaker: BreakerCfg,                        // A4
}
enum FnRule { Allow { max_value: i128 }, ViaEbx /* must go through execute() */, Deny }
```

`__check_auth` order of checks (cheap first, before ML-DSA cost):
1. Envelope (epoch, expiry, lifetime: A7).
2. Breaker state (A4). Frozen → only cancel/sweep paths.
3. For each auth context:
   - `token.transfer(self → to, amt)`: classify `to`. `New` → **must go via the queue** with a first-time delay (A6). Debit the global window. Over the window → `UseQueue`.
   - `token.approve(...)`: denied unless an `approve_rules` entry matches (amount and short expiry).
   - Any call to a contract/function not in `fn_rules` → denied unless the context is `self.execute(...)` (A2).
   - `self` admin/loosening calls → v2 ladder + delays + verifier flag.
   - Anything touching this account's executable (`update_current_contract_wasm`, `follow`) → Release Guard role only.
4. Verifier requirement (A3) for flagged contexts.
5. Signature verification (v1/v2).

Policy changes are loosening changes: delayed by tier (v2) and verifier-flagged.

**Residual:** bugs in policy code become critical (mitigated by v1-grade testing: property tests, fuzzing, mutation). Repeated small drains under the window (mitigated: windows are global per asset, plus the breaker). Value lost *inside* an allowed interaction (bad swap): that's A2's job.

---

## 3. A2: Effect-Bound Execution (EBX)

Full spec: `EFFECT-BOUND-EXECUTION.md`. Summary:

```rust
fn execute(env, calls: Vec<Call>, bounds: Vec<DeltaBound>, tier: Tier) -> Result<(), QuantaError>
// signed by the owner like any self-call: the signature payload covers `calls` AND `bounds`
```
1. Snapshot balances of every tracked asset plus every asset in `bounds`.
2. `authorize_as_current_contract(exact sub-invocations declared in calls)`.
3. Invoke each call.
4. Re-read balances. For each asset: `after − before ≥ bound.min_delta` (outflow limit, or minimum inflow for swaps). Assets without a bound: delta must be ≥ 0. Any violation → `EffectBoundViolated` → the whole transaction reverts.

**Why it matters:** the user signs *outcomes* ("I give at most 100 USDC and receive at least 98 EURC"), and the chain enforces them at execution. Simulation evasion, malicious routers, lying RPCs and drifting prices all hit the same wall. The research's rejected variant ("check the signed intent hash equals simulated state") is unsound. This one is sound because it checks real state after real execution. Precedent: Solana's Lighthouse assertion program and Uniswap's minimum-out checks. **New here:** it is enforced *by the account* as a precondition for touching any non-allowlisted contract.

---

## 4. A3: Two-Stack Intent Verifier

Full spec: `INTENT-VERIFIER.md`. Summary:
- A separate program (Rust CLI first, mobile later) with a different language, dependency set, build pipeline and ideally device.
- It receives **only raw XDR** (the auth entry + transaction), decodes the invocation tree with its own decoder, and checks it against a second decoder (`stellar-xdr` Rust vs an independent minimal decoder). They must agree.
- It renders labels **only from on-chain data** (the account's committed address book, token SAC identities). Flags: `NEW DESTINATION`, `CODE CHANGE`, `ADMIN`, `APPROVE`, `ABOVE BUDGET`, `EBX BOUNDS`.
- It reads state from ≥ 2 independent RPCs and checks they agree (FT7).
- It signs the same `signature_payload` with its own **ML-DSA-65 verifier key**. The account requires that signature for flagged contexts.
- **It can never authorize alone.** A compromised verifier degrades the account to v2 behaviour, never below.

Bybit replay: the tampered UI shows "send 10 XLM", but the payload's tree is `upgrade(…)` or `transfer(all → attacker)`. The verifier displays the truth. No verifier signature → the contract rejects.

---

## 5. A4: Self-tripping breaker

```rust
struct BreakerCfg {
    trip_bps: u32,  hard_bps: u32, window: Delay, // e.g. trip at 20%, hard cap 25% of tracked value per 1 h
    max_new_dests: u32, new_dest_window: Delay,   // e.g. 3 per 24 h
    on_trip: FreezeScope,                         // default Outflows
    ttl: Delay,                                   // auto-expiry (v2 freeze semantics)
}
```
- **The Soroban detail that shapes it:** when `__check_auth` rejects, every write in that transaction reverts, so a *rejected* attempt can't leave a freeze behind. The breaker therefore trips on **successful** activity. Outflows are counted in a global per-asset window. The outflow that pushes the window past `trip_bps` still succeeds (it's below `hard_bps`), and the same call writes `Freeze{by: Breaker, reason}` and emits `breaker_tripped`. Every following outflow fails with `Frozen`.
- Loss bound for a fully compromised hot path: `hard_bps` of tracked value per window, once. Compare Binance's ~20 minutes of repeated sweeps.
- While tripped: only cancel, sweep-to-haven and unfreeze-by-colder-key work. The freeze auto-expires (v2).
- Griefing (a low key tripping it on purpose) costs the owner a bounded, auto-expiring delay, never money.

---

## 6. A5: Honey keys (tripwires that attackers can't tell apart)

**Problem:** attackers sit inside environments for weeks (Binance June→October, Bybit 15 days in AWS, DMM ~2 months). Classic canary tokens alert off-chain. We want an on-chain response at the attacker's **first** use of anything they stole.

**Design:**
- **All session keys are stored as commitments**, never listed: `sha256("QSSK" ‖ account ‖ pubkey ‖ key_id)`. A signer presents `(key_id, pubkey, sig)`. Real sessions and honey keys look identical on-chain and in the planted files.
- A **honey key** is a session with a tiny **bait budget** (e.g. 1–5 XLM, any destination) and a hidden flag inside its stored record: `on_use = Trip`.
- Plant one unique honey key per environment: engineer laptops, CI secrets, the relayer `.env`, password managers, a "backup" file. Format it exactly like a real credential (`key_id` + key).
- **First use succeeds.** The attacker's test payment of 1 XLM goes through, so their key "works", their simulation shows success, and they have no reason to suspect anything. In the same successful call, the account writes `Freeze(All)`, emits `honey_tripped(key_id)` (which identifies the leaking environment) and allows `sweep_to_haven` by anyone.
- Their next, real attempt fails with `Frozen`. The watchtower sweeps the account to the haven and alerts. The incident response team knows *which machine* leaked.
- **Cost:** the bait budget. **Residual:** a patient attacker who never tests stolen keys. The honey keys still sit there, and any later use trips them. Error messages for wrong keys and frozen honey use must be indistinguishable from ordinary ones.

## 7. A6: Destination integrity

- `dest` classes in the policy: `Pinned` (exchange deposit W-address, payroll), `Haven`, `Known(since_ts)`, and implicitly `New`.
- **First-time destination:** any transfer above dust to `New` goes through the queue with a 24 h delay (configurable), regardless of amount. Promoting `New → Known` happens automatically after a successful delayed payment, or explicitly (a loosening change; verifier-flagged).
- **Lookalike blocker** (client + verifier): refuse any destination that shares ≥ 4 leading and ≥ 4 trailing characters with a known destination without being identical. That is exactly the similarity condition the USENIX 2025 study found drives poisoning success.
- **CAP-84 muxed (W…) addresses** for exchange deposits: the deposit id is part of the pinned destination, so "right exchange, wrong memo" errors disappear.
- Scam-coached victims ("move your funds to a safe wallet", typical after the Coinbase data leak): the 24 h delay + guardian notification + a plain-language warning ("Nobody legitimate will ever ask you to move funds to a new address urgently").

---

## 8. A7: Signature lifetime (extends v2)
- v2's envelope already binds `epoch` and `expires_at`. v3 sets strict defaults per class: spend 120 s, queue/cancel 600 s, admin 900 s, guardian approvals 3 days, **verifier co-signatures 300 s**.
- No path exists that "installs" code or delegation from a signature (contrast EIP-7702). Executable changes are Release Guard-only.
- Drift replay: an admin change pre-signed weeks ahead is rejected by lifetime and epoch.

---

## 9. A8–A12 (roadmap, specified now)

**A8 Agent Mandates.** See `AGENT-MANDATES.md`.

**A9 Recovery that deepfakes can't cash out.**
- *Haven landing:* `recovery_execute` first sweeps all tracked assets to the haven, then installs the new key on an empty hot account.
- *Probation:* for 30 days the new key can't change the haven, guardians, policy or mandates, and outflows from the haven need the old break-glass or a full delay.
- *Challenge-bound approvals:* guardians approve only through the verifier app, which reads the on-chain `RecoveryRequest` and shows the new key's fingerprint as words. The guardian must enter the fingerprint words they got from the owner *in person or through a pre-agreed channel* (a weak but real speed bump). The approval signature covers the request id and the fingerprint.
- *Broadcast:* `recovery_initiated` alerts every owner channel (Telegram, email, push, the old devices).

**A10 Use-time executable verification.** On every recovery approval, council approval or verifier co-signature from a *contract* address, `get_address_executable(delegate)` must equal the hash recorded at enrolment. If it changed, that delegate's vote is ignored until the owner re-confirms (a delayed change).

**A11 Coercion resistance (no safety claims).**
- *Provable inability:* a public page generated from on-chain policy ("this account cannot send more than 100 XLM per day; larger amounts wait 72 h with guardian veto"). It lowers the expected payoff for coercers, much like a bank's time-lock safe.
- *Wealth unlinkability:* the haven is stored as a commitment `sha256(haven ‖ salt)`, revealed only at sweep (owner, guardians and Sentinel hold the salt). The public account shows only its hot balance.
- *Duress credential:* a separate passkey or PIN that authorizes a payment from a small decoy account and silently trips the main breaker and alerts guardians. **Strong caveats:** contract code is public, discovery could escalate violence, and delays may prolong captivity. Documented plainly in the UI.

**A12 Integrity of the stack.**
- *Frontend Release Guard:* bundle hashes and ML-DSA release attestations in the release registry (v2). The verifier refuses to relay requests from a bundle whose hash isn't registered.
- *Multi-RPC truth:* the verifier and watchtower require agreement from ≥ 2 independent RPC operators.
- *Entropy assurance:* seed = HKDF(PRF output ‖ OS CSPRNG ‖ user entropy), with known-answer tests and constant-output detection; an opt-in `keygen_build_hash` at account creation; **cohort tripwire:** if Radar sees a mass sweep pattern (Coldcard's fingerprint: hundreds of addresses in minutes, identical fee, no change output), accounts in the same cohort freeze.
- *PQ hardening:* Hybrid default until `ml-dsa` is independently audited; the verifier re-verifies every ML-DSA signature with a second implementation (noble/TS or a separate Rust crate) before co-signing; hedged signing.
- *Fail-closed storage:* no security state in temporary storage; flags stored so that absence = most restrictive (`unfreeze_at` rather than `frozen = true`); a test suite that removes each entry and checks for failure-closed behaviour; the TTL keeper from v2.

---

## 10. Coverage after v3

| Attack replayed | v2 | **v3** | By |
|---|---|---|---|
| Coincheck/Upbit hot drain | Bounds | **Stops** after the breaker trips (loss ≤ budget up to the trip) | A1, A4 |
| Binance signing service | Bounds | **Stops** at the breaker; honey keys catch dwell | A1, A4, A5 |
| Bitget/BigONE forged risk | Bounds | **Stops** (risk control is on-chain) | A1 |
| Bybit masked UI | Bounds | **Stops with the verifier**, bounds without it | A3, A2 |
| Radiant/WazirX | Stops/bounds | **Stops** | A3, A7, Release Guard |
| Drift pre-signed | Bounds | **Stops** | A7 |
| Address poisoning / npm swap | — | **Stops** (blocked or queued 24 h) | A6 |
| Drainer approve | — | **Stops** | A1 |
| Simulation evasion / malicious router | — | **Stops** (loss ≤ signed bounds) | A2 |
| Agent prompt injection | — | **Bounds** to the mandate | A8 |
| Deepfake guardian recovery | — | **Bounds** (haven landing + probation) | A9 |
| Wrench | Bounds | **Bounds**, plus lower expected payoff | A11 |
| QuantaSwitch frontend compromise | — | **Stops with the verifier** | A3, A12 |
| Coldcard-style weak keygen | Bounds | **Bounds** + cohort tripwire | A12 |
| Laundering after exit | — | Roadmap (bonded attestations) | v2 SEP draft |

## 11. New errors (append after v1/v2 codes; keep codes stable)
`ApproveDenied`, `UnknownContract`, `ViaEbxRequired`, `NewDestinationQueued`, `WindowExceeded`, `Frozen` (shared with v2), `VerifierRequired`, `VerifierFlagsMismatch`, `VerifierExpired`, `EffectBoundViolated`, `UndeclaredSubAuth`, `MandateExceeded`, `LifetimeTooLong`, `StaleEpoch` (v2). Honey-key use and wrong-key errors must be indistinguishable to the caller.

## 12. What v3 will not claim
- Bybit-class attacks are **stopped only when the independent verifier is used**. Without it, they're bounded.
- Nothing here guarantees physical safety.
- A user who holds every key, every guardian and the verifier and is fully deceived can still be robbed. v3 makes that require deceiving **two independently built stacks and the chain's own checks at once**.
- Not audited. Testnet only.
