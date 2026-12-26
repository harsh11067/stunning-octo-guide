# QuantaSwitch v2 — RESCUE.md

How a QuantaSwitch account gets back a compromised account **and its money**. This is the design for Pillars 1–3 and 5 (see `VISION.md`). Contract details are in `ARCHITECTURE-V2.md`.

---

## 1. Principles

| # | Principle | Consequence |
|---|---|---|
| R1 | **Assume a key is already stolen** | Every design question starts with "the attacker holds key X" |
| R2 | **Money moves slower than alarms** | Only budgeted amounts move instantly. The rest waits in a public queue |
| R3 | **Cold beats hot** | Precedence between keys is a protocol rule, not a race |
| R4 | **Fail to haven** | When in doubt, funds go to a destination fixed long before the breach |
| R5 | **Safe actions are cheap; dangerous actions are slow** | Freezing, cancelling and sweeping to haven are instant and widely allowed. Changing keys, guardians, haven or limits is delayed in proportion to the key's hotness |
| R6 | **Revocation ≠ replay protection** | Unused signatures must be killable in one call |
| R7 | **Least privilege for helpers** | Bots and helpers (Sentinel, freezers) get powers that can never move funds anywhere except the haven |
| R8 | **Two clocks** | Delays hold in seconds *and* ledgers (CAP-88 ms close times) |

---

## 2. The Authority Ladder

### 2.1 Tiers

| Tier | Key | Where it lives | Typical theft vector |
|---|---|---|---|
| T0 `Session` | Ed25519/ML-DSA session key, scoped and capped | Browser, agent, dApp | XSS, malicious dApp |
| T1 `Classical` | Ed25519 daily key (Armed/Hybrid only) | Wallet extension (Freighter/Varial), passkey | Malware, phishing, quantum |
| T2 `Owner` | ML-DSA owner key (or C+P pre-lockdown, per v1 decision #2) | Passkey-derived seed, password vault | Device compromise |
| T3 `Guardians` | Quorum of guardians (hidden/verified, CAP-71 delegated) | Friends, institutions, other QuantaSwitch accounts, SEP-30 servers | Collusion, SIM swap on a SEP-30 guardian |
| T4 `BreakGlass` | WOTS one-time key (24 words) | Paper, offline | Physical theft (rare) |
| — `Sentinel` | Helper role, **not** a tier | Watchtower | Server compromise |

### 2.2 Precedence rules

1. **Cancel rule.** A pending action created at tier *t* can be cancelled by any tier ≥ *t*. Equal tiers can cancel each other (owner vs thief with the same key → stalemate, never a loss).
2. **Override rule.** A tier > *t* can additionally *replace* the pending action (e.g. guardians cancel a thief's haven change and install a freeze).
3. **Delay rule.** Security-reducing changes wait `delay(tier)`. Colder tiers wait less:

| Change | T1 Classical | T2 Owner | T3 Guardians | T4 Break-glass |
|---|---|---|---|---|
| Raise an instant budget | not allowed | 3 d | 2 d | 1 d |
| Change the haven | not allowed | 14 d | 7 d | 3 d |
| Change guardians | not allowed | 7 d | — (recovery path) | 1 d |
| Loosen the release policy | not allowed | 14 d | 7 d | 3 d |
| Remove queue protection | never | never | never | never |

   Tightening is always **instant**: lower budgets, add a canary, move the sunset earlier, add guardians, freeze, bump epoch, pin.

4. **Recovery exception (kept from v1).** Guardian recovery of the owner key keeps the v1 semantics: a delay plus an owner veto (veto needs full admin, v1 decision #2). The ladder adds a safety net around it: if the owner key is vetoing guardians while guardians are cancelling the owner's outflows, the account enters **Contested** (§6), and contested accounts fail to haven.

### 2.3 How the contract knows the tier of an action
`__check_auth` sees the signature kind and the arguments of the self-call it authorizes. Every ladder-aware function takes an explicit `tier: Tier` argument, and `__check_auth` rejects the call unless the signature actually provides that tier (`Session` signature → T0, etc.). The function body stores `tier` with the pending action. No hidden state, and it's testable as a pure function.

---

## 3. The Rescue Vault

### 3.1 Two lanes
- **Instant lane:** v1 per-token allowances and session caps, unchanged. Loss to a stolen hot key ≤ the instant budget (shown as `quantum_at_risk`, renamed **at-risk now** in v2 since it now covers every hot-key theft, not just quantum).
- **Queued lane:** anything above the instant budget, and **every** `approve`/allowance grant above a threshold, must go through:

```
queue_transfer(token, to, amount, tier) ─► Pending{id, unlock_at(ts, ledger), tier, created_by_sig_kind}
          │                                         │
          │   any tier ≥ creator: cancel_queued(id) │   after unlock: execute_queued(id)  (permissionless)
          ▼                                         ▼
     Cancelled (event)                     token.transfer(self → to)  (contract's own invoker auth)
```

- A direct `token.transfer(from = account)` above the instant budget is rejected in `__check_auth` with `UseQueue`.
- Queue delay is per token and per size band: `≤ 10× budget → 6 h`, `> 10× → 24 h`, `> 50% of balance → 72 h` (configurable, dual clock).
- **Fast lane by co-signature:** a queued item can be released early if a colder tier co-signs (`release_early(id, tier)` with tier > creator), e.g. owner + one guardian for a big but legitimate payment. Thieves holding only hot keys can't use it.
- Allowlisted destinations (your exchange deposit, your own haven) can have shorter delays. Adding an allowlist entry is a delayed, security-reducing change.

### 3.2 The haven
- `haven: Option<Address>`, typically a **cold QuantaSwitch account** created as a pair at genesis (`factory.deploy_pair`): no Ed25519 key, no sessions, PostQuantum from birth, controlled by break-glass + guardians. It can also be a hardware-wallet G-account or an institution's custody address.
- `propose_haven(addr, tier)` → pending, delay by tier (§2.2). `cancel_haven` by any tier ≥ creator. `activate_haven` permissionless after the delay.
- **Verified haven:** if the haven is a contract, CAP-68 `get_address_executable` must resolve to an approved QuantaSwitch wasm hash (or the account owner explicitly accepts an unverified haven with a long delay).

### 3.3 Fail-to-haven
`sweep_to_haven(tokens: Vec<Address>)`:
- Moves full balances of the listed tokens to the haven, cancels all queued outflows, revokes all sessions, bumps the epoch.
- **Who can call it:** any tier, the Sentinel, and **anyone at all** while the account is `Frozen`, `Contested` or locked down.
- Why it's safe to let anyone call it: the destination was committed long before any breach and changing it takes days. A thief who triggers a sweep sends your money to *your* haven. The worst case is inconvenience.
- Limits: only SAC/SEP-41 balances held directly by the account. Positions inside other protocols (Blend loans, LP shares) are listed as "manual" by Radar.

---

## 4. Revocation: epochs and expiry

### 4.1 Signature envelope v2
```
QuantaSigV2 = { epoch: u32, expires_at: u64 (unix seconds), inner: QuantaSig }
message     = sha256("QS2" ‖ signature_payload ‖ be32(epoch) ‖ be64(expires_at))
```
The contract verifies `inner` over `message` instead of the raw payload. So we get epoch and expiry **today, on Protocol 30**, without waiting for CAP-90. (CAP-90's custom payload, a draft for Protocol 31, will later let wallets carry this natively. The design maps 1:1.)

Checks in `__check_auth`:
- `epoch == cfg.epoch`, else `StaleEpoch`.
- `now_ts ≤ expires_at`, else `SignatureExpired`.
- `expires_at − now_ts ≤ max_validity(class)`, else `ValidityTooLong`. Defaults: spend 120 s · queue/cancel 600 s · admin 900 s · guardian approvals 3 days (guardians are slow humans).

### 4.2 `bump_epoch(tier)`
Instant, allowed for every tier and the Sentinel. Invalidates every signed-but-unsubmitted entry: phished signatures, intercepted guardian approvals, pre-signed agent payments. Host nonces still prevent reuse of submitted ones. **Replay protection + revocation = complete.**

### 4.3 Address binding
The SDK uses CAP-71-02 `SOROBAN_CREDENTIALS_ADDRESS_V2` (address-bound payload, Protocol 27) so the authorized address is inside the signed preimage. That's defence in depth against cross-account signature confusion.

---

## 5. Freeze and the Sentinel

### 5.1 Freeze
`freeze(scope, tier)` with `scope ∈ {Outflows, Admin, Sessions, All}`:
- Allowed for any tier ≥ T1, for guardians individually (a **Freezer** role, no quorum needed) and for the Sentinel.
- **Auto-expires** after `freeze_ttl` (default 24 h). Extending needs a guardian quorum or the owner. This stops a malicious freezer from locking you out forever.
- Rate limit: one freeze per freezer per 7 days.
- `unfreeze(tier)` needs T2 or colder, after a 1 h cool-down (stops a thief with T1 from instantly undoing a guardian's freeze).
- While frozen: instant lane closed, queue paused (timers keep running but nothing executes), `sweep_to_haven` open to everyone.

### 5.2 Sentinel: helpful power that can't steal
The Sentinel is an address with a role mask `{Freeze, Sweep, BumpEpoch, Pin}`. It **cannot** queue, spend, change config or recover. Worst case if the Sentinel server is compromised: your account freezes for 24 h, or your money moves to your own haven. In exchange it reacts in seconds, 24/7.

**Detection (watchtower):**
- Rules: new destination + large queue, a burst of instant-lane spends, an epoch bump not done by the owner, a haven proposal, a guardian-set change, a session created at an odd hour, a canary event, a release proposal violating the account's policy.
- Model: per-account behavioural baseline (amount distribution, counterparties, time-of-day, cadence) → anomaly score, with an isolation forest or a small autoencoder over features. Thresholds are per account. Every Sentinel action carries a reason code in the event, so humans can audit it.
- Escalation: score > τ1 → push alert; > τ2 → `freeze(Outflows)`; > τ3 or explicit rule hits (haven change + big queue) → `freeze(All)` + alert guardians; owner confirms "it was me" with one T2 signature to unfreeze.

---

## 6. Contested accounts

**Contested** is entered automatically when, within 72 h, a lower tier's pending action has been cancelled by a higher tier **and** a higher tier's action has been vetoed or cancelled by a lower or equal tier. That's the signature of two parties fighting over one account.

While contested:
- Outflows and config changes are frozen (except tightening).
- `sweep_to_haven` is open to anyone. The watchtower triggers it immediately.
- Exit from Contested: break-glass rotation, **or** a guardian recovery that completes its delay without a valid veto, **or** 30 days passing (then normal rules resume with all sessions revoked).

Result: in the worst case (thief holds every hot key and keeps vetoing), the money still ends up in the haven. **No stalemate loses funds.**

---

## 7. Hidden and verified guardians

### 7.1 Hidden guardians
- Store `commitments: Vec<BytesN<32>>`, each `sha256("QSG" ‖ account ‖ xdr(guardian_address) ‖ salt32)`.
- Recovery reveals `(address, salt)` pairs. The contract checks the commitments, then requires each guardian's authorization.
- With CAP-71-01, the whole quorum signs in **one** `SorobanAuthorizationEntry` using `delegate_account_auth`, nested to any depth. Guardians that are themselves QuantaSwitch accounts verify their own ML-DSA signatures.
- Post-quantum: it's only hashes. Privacy: attackers can't target, bribe or SIM-swap guardians they can't identify. Salts live on each guardian's device and in the owner's encrypted backup.

### 7.2 Verified guardians (CAP-68)
When a contract address is added as a "post-quantum guardian", the account calls `get_address_executable` and requires the resolved wasm hash to be in the **release registry's approved list**. That stops an attacker from offering a "PQ guardian" contract that is secretly controlled by an Ed25519 admin. For accounts following a CAP-85 reference, the host resolves it to the current wasm, which is exactly what we want to vet.

### 7.3 SEP-30 guardians (Web2-friendly)
A SEP-30 recovery server (email/phone authentication) can be one guardian vote before Q-Day. Its key is Ed25519, so v1 decision #5 already refuses it after lockdown. One SEP-30 server alone can never reach quorum (enforced: at most ⌊threshold/2⌋ Ed25519 guardians count). This is how non-crypto users get recovery without three crypto friends.

---

## 8. Scenario playbooks

| Scenario | What the attacker can do | What the owner/helpers do | Max loss |
|---|---|---|---|
| **Ed25519 daily key stolen** | Instant-lane spends; queue large ones; can't change config (T1 can't) | Sentinel freezes on anomaly; owner cancels queue (T2 ≥ T1), bumps epoch, rotates classical via finalize or recovery | Instant budget |
| **ML-DSA owner key stolen** (device malware) | Queue outflows, propose haven change (14 d), propose guardian change (7 d) | Guardians (T3) cancel and freeze; break-glass rotates the owner key; or sweep to haven | Instant budget |
| **C + P both stolen** (pre-lockdown, full admin) | All of the above, plus veto guardian recovery | Contested → fail-to-haven; break-glass ends it | Instant budget |
| **Everything hot + guardians colluding** | Queue, haven change at T3 (7 d) | Break-glass (T4) cancels everything; Sentinel alerts during the 7 days | Instant budget |
| **Phished signature** (user signed a malicious tx) | Use it until expiry | Expiry ≤ 2 min; `bump_epoch` kills it; large amounts queue anyway | Instant budget |
| **Malicious dApp session** | Spend its cap within scope | Revoke; caps bound it | Session cap |
| **Device lost, nothing stolen** | — | v1 guardian recovery (delay + veto) | 0 |
| **Quantum break** | Forge Ed25519 | v1 canary lockdown; v2 queue still protects ML-DSA-held funds | v1: allowance until latch; v2: same |
| **Malicious upgrade** | Code swap for followers | Release Guard exit window + `pin_if_policy_violated` (see `RELEASE-GUARD.md`) | 0 for pinned / policy accounts |
| **SIM swap on a SEP-30 guardian** | One guardian vote | Quorum and the Ed25519-guardian cap prevent takeover | 0 |
| **Funds already left** (instant budget) | Spent | Compromise Attestation → issuers with clawback, anchors, exchanges can act on evidence | Depends on third parties |

---

## 9. Compromise Attestation (ecosystem)

When a breach is confirmed by T2+ (or by a guardian quorum), the account can publish an **incident record** to an `incident-registry` contract:

```
Incident {
  account, reported_by_tier, compromised_since_ledger,
  disputed_txs: Vec<BytesN<32>>,          // transaction hashes
  disputed_destinations: Vec<Address>,    // where funds went (not an accusation; "received disputed funds")
  evidence_uri, evidence_hash,
  status: Open | Withdrawn | Resolved
}
```
- Consumers: **issuers** with `AUTH_CLAWBACK_ENABLED` (SAC `clawback` works on contract balances too), anchors (SEP-6/24), exchanges, compliance tools. All of them can query before crediting deposits.
- It's evidence, not a verdict. Only the account's ladder can file (a thief holding only hot keys can't). Recipients get an appeal field. Records are never used to rate or label people.
- For network-level emergencies, CAP-77 (Protocol 26) lets validators vote to freeze specific ledger entries for corruption/vulnerability recovery. A standard, signed incident format is the kind of evidence such a process needs.
- Proposed as a SEP: see `SEP-DRAFT-compromise-attestation.md`.

---

## 10. Legacy Shield: classic G-accounts

### 10.1 Dormancy Plans (live today, no contracts)
Classic Stellar has transaction **preconditions** (CAP-21, Protocol 19): `minSeqAge`, `minSeqLedgerGap`, `ledgerBounds`, `timeBounds`, `extraSigners`.

```
Evacuation tx:  source = G-account, seqNum = current + 1,
                preconditions: minSeqAge = 365 days,
                ops: payments / SAC transfers of every balance → QuantaSwitch account or heir
                signed now by the owner, stored by the watchtower / heirs / printed
```
- If the owner does **anything**, the sequence number moves and the pre-signed transaction becomes permanently invalid. The wallet re-signs a fresh plan in the background after each activity.
- If the owner goes silent for a year, anyone holding the plan can submit it, and funds land in the owner's QuantaSwitch account (or with heirs).
- It's an opt-in answer to SDF's dormant-account question: accounts that set a plan are not "dormant without a fate".
- Caveats: a thief holding the G secret key is not stopped by this (it's a dormancy tool, not a theft tool). Reserves and trustlines need care, and Radar's planner computes the exact operations.

### 10.2 Compromise detection
CAP-67 (Protocol 23) unified asset events: classic payments emit SAC-style `transfer` events. The watchtower subscribes via `getEvents` filtered by the G-address and alerts on unexpected outflows. That's one code path for classic and contract accounts. Combined with the Radar migration planner, it offers "move the rest now" in one tap.

### 10.3 Shield mode (when CAP-72 lands; draft today)
CAP-72 adds **delegated signers** to G-accounts: contract addresses whose `__check_auth` authenticates Soroban authorization entries for the G-account. It also makes every G-account a built-in contract with account-management functions "necessary for the recovery flows".
- QuantaSwitch becomes a delegated signer on the user's G-account with high weight. The master key is reduced (low weight), so it can't remove the shield alone.
- The G-account gets the Rescue Vault, the ladder, ML-DSA and guardians **without changing its address or moving funds**.
- Until then: the design, the tests against a local protocol build if available, and the SDK interface are ready. Labelled "ready for CAP-72".

---

## 11. What the user sees (summary; full spec in `FRONTEND-V2.md`)
- **Rescue tab:** the ladder as a vertical stack of keys from hot to cold, each with status. The outflow queue with countdowns and Cancel buttons. A big **Sweep to haven** button.
- **"It wasn't me" flow:** one tap → bump epoch + freeze + cancel all queued items + show the incident draft.
- **Stage badge:** Stage 0/1/2 and what's missing for the next stage.
