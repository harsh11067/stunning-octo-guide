# QuantaSwitch v2 — TEACH-V2.md

The new ideas in v2, explained from first principles, each with a one-line version for judges. Read [LEARN.md](../LEARN.md) (v1) first for ML-DSA, the canary, custom accounts and WOTS.

---

## 1. Assume breach
Security engineering moved from "keep attackers out" to "assume they're in and limit what they can do" (zero trust). Wallets never made that move: a valid signature is treated as the owner. v2 treats a valid signature as **evidence of a key**, not proof of the owner, and asks: *which key, how hot, and can a colder key disagree?*

> **To a judge:** "We assume your keys are already stolen and design so the money still comes back."

## 2. Vault covenants
A **covenant** restricts *where and when* coins can move, not just *who* signs. Bitcoin researchers proposed vaults (BIP-345, OP_VAULT): withdrawals wait in a delay period during which a recovery key can claw them back to a safe address. Bitcoin can't do it natively yet. A Soroban custom account can, because `__check_auth` sees exactly what's being authorized (token, amount, destination) and can refuse anything that doesn't go through the queue.

Key pieces: **instant budget** (small, fast), **queue** (big, slow, public), **cancel by colder key**, **haven** (pre-committed safe destination), **fail-to-haven** (anyone can trigger it in an emergency because the destination is fixed).

> **To a judge:** "Small payments are instant. Big ones wait in public, and a colder key can cancel them or send everything to your haven."

## 3. Cold beats hot
Keys differ in how exposed they are: a browser session key is hot, a paper phrase in a drawer is cold. When two people hold valid keys to one account, today's chains let the fastest transaction win. v2 makes precedence a rule: **a pending action can be cancelled by any key at least as cold as the one that created it**, and loosening changes wait longer the hotter the key. The race disappears.

Why the contract can trust the tier: every ladder-aware call carries a `tier` argument, and `__check_auth` (which sees both the signature and the call's arguments) refuses the call unless that signature provides that tier.

> **To a judge:** "When thief and owner both hold keys, the colder key wins by rule, not by speed."

## 4. Replay protection is not revocation
- **Replay protection** (Soroban nonces): a submitted signature can't be used again.
- **Revocation:** a signature that was *never submitted* (phished, intercepted, pre-signed for an agent) stops working on demand.

Nonces give you the first only. v2 adds an **epoch** and an **expiry** inside the message the account verifies: `msg = sha256("QS2" ‖ payload ‖ epoch ‖ expires_at)`. Bump the epoch and every outstanding signature dies. Cap the expiry per action, and a phished spend signature is worthless after ~2 minutes. (CAP-90, a Protocol 31 draft, will let wallets put this into a native "custom payload". Our envelope does it today.)

> **To a judge:** "Nonces stop reuse. Epochs stop signatures you haven't used yet. You need both."

## 5. Two clocks (CAP-88)
Protocol 30 added millisecond close times. Several ledgers can now close within the same second. A delay written as "17,280 ledgers ≈ 1 day" can therefore become much shorter in real time. v2 delays are satisfied only when **both** enough seconds (ledger close timestamp) and enough ledgers have passed.

> **To a judge:** "Faster ledgers mean ledger-count timelocks quietly shrink. Ours count seconds and ledgers."

## 6. CAP-85: shared code references
Normally each Soroban contract instance stores its own Wasm hash. CAP-85 (Protocol 28) adds an executable that points to `(owner contract, tag)`. The owner keeps the actual Wasm hash in a protected storage entry: it can only hold a hash of existing Wasm and can't be deleted. Update that one entry and every instance pointing at it runs the new code in the same ledger. It's the Stellar analogue of Ethereum's **beacon proxy**, without `delegatecall`.

The catch, in the CAP's own words: the owner gets arbitrary access to every instance. And updating the tag emits **no per-instance event**, so you must watch the owner contract.

Instances can switch back and forth between "direct Wasm hash" (**pinned**) and "reference" (**following**) with `update_current_contract_wasm` / `update_current_contract_executable_ref`.

> **To a judge:** "CAP-85 lets one transaction fix every account. We built the guardrails so that power can't be abused."

## 7. Exit windows and self-defending accounts
Ethereum rollups are rated by "stages" (L2BEAT). One key criterion is an **exit window**: users must have time to leave before an upgrade they disagree with takes effect. Release Guard gives every following account a notice period (14 days on stable) and goes one step further. Each account stores its own **release policy**, and `pin_if_policy_violated()` lets *anyone* ask the account's **current** code to evaluate the pending release against that policy and pin itself if it fails. The new code never gets a vote on whether it's acceptable.

Important limit: **rollback fixes honest bugs, not malice.** Malicious code that runs even once could detach an account from the reference. That's why the exit window and policies, not rollback, are the defence.

> **To a judge:** "Every account carries its own upgrade rules, and its current code enforces them before any new code arrives."

## 8. Verified releases (SEP-46/48/55/58)
- **SEP-46** puts build metadata (repo, commit, toolchain) *inside* the Wasm.
- **SEP-55:** a CI system signs an attestation that it built these bytes from that commit.
- **SEP-58:** an independent party rebuilds from source and gets identical bytes.
- **SEP-48:** the contract interface spec, so we can diff functions and types between versions.

Together: you know *what* code is proposed, *who* built it, that *someone else* reproduced it, and *what changed* at the interface.

## 9. Differential Authorization Replay (DAR)
The question auditors really care about for an account upgrade: *does the new code decide differently?* DAR replays every recorded authorization (real transactions + the adversarial test corpus) through the old and new Wasm with the same state, and reports changed decisions. `deny→allow` changes are where security regressions hide, so they must be listed and explicitly approved.

> **To a judge:** "Before an upgrade, we re-run every past authorization through the new code and show every decision that changed."

## 10. CAP-71: delegated authentication
CAP-71-01 (Protocol 27) lets an account's `__check_auth` hand verification to other addresses with `delegate_account_auth`. All delegates share the top-level payload and context, and it nests. Practical effect: a 3-of-5 guardian quorum, or a release council, signs inside **one** authorization entry instead of five. CAP-71-02 adds address-bound payloads, so the signed preimage names the account being authorized.

## 11. CAP-68: who runs what code
`get_address_executable(addr)` returns the Wasm an address runs, resolving CAP-85 references to the current Wasm. QuantaSwitch uses it to refuse impostor "post-quantum guardians" and to verify havens and council members.

## 12. Classic Stellar's hidden tools
- **CAP-21 preconditions:** a transaction can require that the source account's sequence number hasn't changed for N seconds (`minSeqAge`). Pre-sign an evacuation with that precondition and you have a **dead-man's switch** that any owner activity cancels. That's our Dormancy Plan.
- **CAP-67 unified events:** classic payments emit SAC-style events, so one event pipeline watches both G-accounts and contract accounts.
- **CAP-72 (draft):** contract signers for G-accounts, plus a built-in contract interface for every G-account aimed at recovery flows. When it lands, a G-account can be protected by a QuantaSwitch contract without moving funds.
- **Claimable balances with predicates:** time-conditioned transfers, an alternative haven for users without smart accounts.

## 13. Least privilege for helpers
Bots that can save you can also hurt you. The Sentinel gets a role mask: freeze (auto-expiring), sweep (only to your haven), bump epoch, pin. Every power it has is either reversible or can only move money to *you*. That's how automation becomes safe enough to run 24/7.

## 14. Security Stages
One number per account, computed on-chain: Stage 0 (exposed), Stage 1 (protected: armed, guardians, break-glass, canary, queue), Stage 2 (sovereign: post-quantum, haven, verified or hidden guardians, pinned or a strict release policy). Borrowed from L2BEAT's framework because users understand "get to the next stage" better than any list of features.

---

## Q&A drill (v2)
1. **"Isn't an upgradeable security account a contradiction?"** Default is pinned. Following is opt-in, delayed and policy-checked by the current code. And without upgrades, bug fixes never reach users who don't migrate.
2. **"Can a thief just call `sweep_to_haven`?"** Yes, and the money goes to *your* haven, fixed long before the theft. That's the point.
3. **"What if the thief has every key?"** Then they don't have the break-glass phrase on paper, or the guardians. The account becomes Contested and fails to haven. If they truly hold everything including paper and guardians, no system can tell them apart from you.
4. **"What can a stolen daily key take?"** The instant budget, shown live. Everything else waits.
5. **"Why not CAP-90 for expiry?"** It's a Protocol 31 draft. Our envelope gives the same guarantee today and maps onto CAP-90 later.
6. **"Who's on the release council?"** Post-quantum QuantaSwitch accounts (verified via CAP-68), with their own vaults and guardians. Accounts choose which auditors they require.
7. **"How do classic accounts benefit today?"** Dormancy Plans (CAP-21), outflow alerts (CAP-67), Radar migration. Shield mode on CAP-72.
8. **"Can rollback undo a malicious upgrade?"** Not reliably, since malicious code can detach. That's why we rely on exit windows and self-pinning, and say so.
