# QuantaSwitch v3 — RESEARCH-AGENDA.md

Where QuantaSwitch can contribute something genuinely new beyond the product: standards, protocol proposals and measurements.

## 1. Standards (SEP drafts)
| Draft | Problem | Proposal |
|---|---|---|
| **Soroban Intent Summary (clear signing for auth trees)** | Wallets render Soroban auth entries inconsistently; ERC-7730 exists for EVM but Soroban's structured payloads deserve better | A canonical, deterministic rendering of `SorobanAuthorizedInvocation` + flags (NEW_DEST, CODE_CHANGE, ADMIN, APPROVE, ABOVE_BUDGET) + a displayed-vs-signed equivalence rule; conformance vectors |
| **Effect Bounds for contract accounts** | Users sign calls, not outcomes | A standard `execute(calls, bounds)` interface and bound semantics, so wallets and dApps interoperate with any account that enforces outcomes |
| **Independent Verifier co-signature** | No standard for second-stack verification | Message format (`"QS3-VERIFY" ‖ payload ‖ flags ‖ expires_at`), flag registry, discovery via SEP-47 |
| **Compromise Attestation** (from v2) | Laundering in 29 minutes | Bonded, expiring, appealable on-chain incident records |

## 2. Protocol proposal (CAP)
**Outflow limits for classic accounts.** 11.35M classic accounts can't run `__check_auth`. A precondition or account flag that enforces a per-window outflow cap and a delay above it, natively in the protocol, would protect them without migration (an extension in the spirit of CAP-21 preconditions). Discuss alongside SDF's planned classic PQ signers and CAP-72.

## 3. Papers and measurements
1. **"Consensus-enforced risk control":** across the 2024–2026 incident corpus, how much loss would on-chain velocity caps and breakers have prevented, at what liquidity cost for exchanges?
2. **Address poisoning on Stellar:** no Stellar equivalent of the USENIX 2025 study exists. Radar's full-network index makes it feasible (dust transfers from lookalike G-addresses).
3. **Honey-key economics:** optimal decoy density versus attacker key-testing behaviour, using observed dwell times (weeks to months).
4. **Effect-bound execution soundness on Soroban:** formal statement and proof sketch that, given no reentrancy and explicit sub-authorization, the account's tracked balances can't decrease beyond bounds.
5. **Provable inability against coercion:** do publicly verifiable delays change attacker payoff? (Requires care and ethics review; no human-subject claims without it.)

## 4. Open problems we don't solve
- Fully deceived owner who also controls the verifier device and every guardian.
- Physical safety.
- Native XLM can't be frozen by anyone after it leaves.
- Value held as protocol-internal positions (outside token balances) is outside EBX bounds.
