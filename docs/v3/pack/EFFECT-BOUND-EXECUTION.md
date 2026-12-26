# QuantaSwitch v3 — EFFECT-BOUND-EXECUTION.md

## Sign outcomes, not calldata

> Every wallet shows you a *prediction* of what a transaction will do, then asks you to sign the *transaction*. Attackers live in the gap. EBX closes it: you sign the outcome, and the chain refuses any other outcome.

---

## 1. The gap EBX closes

| Attack | What the user saw | What happened |
|---|---|---|
| Radiant 2024 | Benign transaction; **Tenderly simulation passed** | `transferOwnership` |
| Bybit 2025 | Normal transfer in the Safe UI | Implementation swapped via `delegatecall` |
| Simulation evasion ("red pill", wallet SoK) | Honest simulation | The contract detects simulation and behaves differently on-chain |
| KelpDAO 2026 | Data from a compromised RPC | False state |
| Malicious router / poisoned DeFi frontend | "Swap 100 USDC for ≥ 98 EURC" | The router drains the account |

All of them depend on one thing: **the signature commits to a call, and the call's effects are only predicted.** EBX makes the signature commit to *bounds on effects* that are checked against **real state after real execution**.

---

## 2. Why Soroban makes this sound (and EVM doesn't, easily)

1. **No standing allowances needed.** A contract can move the account's tokens only if the account authorizes that exact invocation.
2. **No reentrancy into the same contract by default.** A callee can't call back into the account mid-execution.
3. **`authorize_as_current_contract`** lets the account pre-authorize *exactly* the deeper sub-invocations it intends (e.g. a router calling `token.transfer(from = account)`), and nothing else.
4. **Atomicity.** If the post-check fails, the whole transaction reverts, including every transfer made inside it.

---

## 3. Interface

```rust
#[contracttype] pub struct Call {
    pub contract: Address,
    pub func: Symbol,
    pub args: Vec<Val>,
    pub sub_auth: Vec<InvokerContractAuthEntry>,  // exact deeper invocations the account will authorize
}

#[contracttype] pub struct DeltaBound {
    pub asset: Address,      // SAC or SEP-41 token
    pub min_delta: i128,     // after − before ≥ min_delta. Negative = max outflow. Positive = required inflow.
}

pub fn execute(env: Env, calls: Vec<Call>, bounds: Vec<DeltaBound>, tier: Tier) -> Result<Vec<Val>, QuantaError>;
pub fn queue_execute(env: Env, calls: Vec<Call>, bounds: Vec<DeltaBound>, tier: Tier) -> Result<u64, QuantaError>; // large outflows
pub fn run_queued_execute(env: Env, id: u64) -> Result<Vec<Val>, QuantaError>;                                      // permissionless after delay
```

`execute` is a self-call, so the owner's signature (via `__check_auth`) covers `calls` **and** `bounds`. The bounds are part of what is signed.

---

## 4. Algorithm

```
execute(calls, bounds, tier):
  self.require_auth()                                  // __check_auth: envelope, breaker, ladder, verifier flag, crypto

  // 0. Static checks (also in __check_auth for early, cheap rejection)
  require calls.len() ≤ 8 and bounds.len() ≤ 16
  for c in calls:
      require c.contract ≠ self                        // no self-calls through the executor
      require not is_approve(c) and no approve in c.sub_auth
      require not is_executable_change(c)
      require policy.fn_rules[(c.contract, c.func)] ∈ {Allow, ViaEbx}   // unknown → Deny unless policy says ViaEbx-any
  assets = policy.tracked_assets ∪ bounds.assets       // bounded set (≤ 16)

  // 1. Snapshot
  before[a] = token(a).balance(self) for a in assets

  // 2. Execute exactly what was signed
  for c in calls:
      if c.sub_auth non-empty: env.authorize_as_current_contract(c.sub_auth)
      results.push(env.invoke_contract::<Val>(&c.contract, &c.func, c.args))

  // 3. Post-conditions on REAL state
  for a in assets:
      delta = token(a).balance(self) − before[a]
      bound = bounds.get(a).unwrap_or(0)               // unbounded tracked assets must not decrease
      require delta ≥ bound                            else EffectBoundViolated(a, delta, bound)

  // 4. Accounting
  outflow_value = Σ max(0, −delta[a]) valued per policy (per-asset windows, no oracle needed)
  debit velocity windows; maybe trip breaker (A4)
  emit ("qs3","executed", hash(calls, bounds), deltas)
  return results
```

**Over-budget outflows.** If any `−bound` exceeds the instant budget for its asset, `execute` is refused with `UseQueue`. The user calls `queue_execute`. After the delay, anyone runs it, and **the bounds are still enforced at that later time**, so a price that moved, or a router that changed, can't hurt the account. It just reverts.

---

## 5. What the user (and the verifier) sees

The UI and the Intent Verifier render the **bounds**, not the calls:

```
You give at most     100.00 USDC
You receive at least  98.00 EURC   (EURC · issuer GDHU…EURC, verified)
Nothing else in this account can decrease.
Calls: 1 · router CDLZ…ROUT (allowlisted: Soroswap router)  ▸ details
```

Humans can check two numbers. They can't check calldata. That's the WYSIWYS fix: **the thing that's easy to read is the thing that's enforced.**

---

## 6. Policy integration (`__check_auth`)

- Any authorization context targeting a contract **not** in `fn_rules` as `Allow` is rejected, **unless the context is `self.execute`** (or `queue_execute`). So the only way to touch an unknown contract is under bounds.
- `fn_rules` can mark a function `ViaEbx`: even allowlisted, it must be called through `execute` (default for routers, lending pools and bridges).
- Direct SAC `transfer` stays outside EBX (destination policy A6 applies). EBX is for interactions.

---

## 7. Security analysis

| Concern | Answer |
|---|---|
| A callee calls back into the account | Soroban disallows re-entry into a contract already on the call stack |
| A callee moves the account's tokens beyond the bounds | Post-check fails → the whole transaction reverts |
| A callee moves an asset that isn't tracked | It needs the account's authorization; only the declared `sub_auth` entries are granted. Each `sub_auth` token transfer must name an asset in `assets` (checked statically) |
| A callee sets an allowance for later | `approve` is never authorized (static check + policy) |
| A callee deposits worthless "receipt tokens" | Bounds only say *you got ≥ X of token T*. The verifier shows T's identity (SAC asset code + issuer, or an allowlisted contract). A fake T fails identity display, not the bound |
| Simulation evasion | Irrelevant: checks run at execution |
| Lying RPC | Irrelevant to enforcement: the chain reads its own state |
| Value outside balances (positions, governance rights, NFTs) | **Not covered.** Positions are protocol-internal state. Mitigation: allowlist protocols, and bound the receipt or position token |
| Resource exhaustion by the callee | The transaction fails, nothing moves |
| Front-running between queue and execution | Bounds are rechecked at execution time |

**Honest limit:** EBX bounds *what leaves*, not *whether the deal was good*. A user who signs "give 100 USDC, receive ≥ 1 EURC" gets exactly that. The verifier flags bounds whose implied price is far from a reference (multi-RPC SDEX/AMM quote) as `BAD RATE`.

---

## 8. Cost
- One `balance` read per tracked asset, before and after (≤ 16 → ≤ 32 cross-contract reads).
- Static checks over ≤ 8 calls.
- Measured on Day 1 in `BENCHMARKS.md`. If cost is high, `tracked_assets` defaults to the assets actually held (≤ 6 for most users).

---

## 9. Tests (summary; full list in TESTS-V3)
- Malicious router mock that pulls 2× the declared amount → revert.
- Mock that behaves honestly when `ledger.sequence()` is even (simulation) and drains when odd → revert at execution (simulation-evasion replay).
- Undeclared `sub_auth` attempt → auth failure.
- Unbounded tracked asset decreases → revert.
- Queued execute, price moves past the bound → revert at run time; nothing lost.
- Property test: for random call graphs with adversarial mocks, ∀ asset: final balance ≥ initial + bound.

---

## 10. Prior art and what's new
- **Solana Lighthouse** (assertion instructions appended to transactions), **Uniswap's min-out** and slippage checks, and Ethereum's "transaction assertions" research all check outcomes.
- **New in QuantaSwitch:** the check is **mandatory and enforced by the account itself**, as the *only* path to non-allowlisted contracts, with signed bounds as the human-readable intent, independently co-verified (A3), and combined with velocity windows and a breaker.
