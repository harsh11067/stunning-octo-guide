# QuantaSwitch v3 — AGENT-MANDATES.md

## Give agents mandates, not keys

AI agents already pay for things on Stellar (x402 per-request payments, MPP sessions). An agent reads untrusted text all day, so **assume it will be prompt-injected**. The question isn't "can we stop the injection?" but "what can an injected agent do?" Mandates make the answer small, specific and on-chain.

---

## 1. Mandate

```rust
#[contracttype] pub struct Mandate {
    pub id: u32,
    pub key_commitment: BytesN<32>,            // sha256("QSMD" ‖ account ‖ agent_pubkey ‖ key_id), unlisted like honey keys
    pub alg: SigAlg,                           // Ed25519 or ML-DSA (agents on servers: prefer ML-DSA)
    pub purpose_hash: BytesN<32>,              // hash of a human-written purpose ("buy weather API calls for app X")
    pub payees: Vec<Address>,                  // allowed destinations (incl. W-addresses, CAP-84)
    pub functions: Vec<(Address, Symbol)>,     // allowed contract functions (e.g. MPP channel open/top-up)
    pub per_call_max: Vec<(Address, i128)>,    // per asset
    pub budget: Vec<(Address, i128, Delay)>,   // per asset per window
    pub require_ebx: bool,                     // all interactions through execute() with bounds
    pub expires_at: u64,
    pub escalation: Escalation,                // Deny | AskOwner | AskVerifier
}
```
Rules in `__check_auth` when the signature is a mandate key:
- Destination ∈ `payees`, function ∈ `functions`, amount ≤ `per_call_max`, window budget available, not expired.
- No admin, no approve, no new destinations, no mandate changes, ever.
- Anything outside → `MandateExceeded`. If `escalation = AskVerifier`, the SDK turns it into a request the human approves on the Intent Verifier (two-stack rule).
- Mandate use counts toward the account's velocity windows and breaker.

## 2. Why this beats "session keys with a cap"
| Attack | Session key + cap | Mandate |
|---|---|---|
| Injected "pay this invoice" to a new address | Paid (within cap) | Refused (not a payee) |
| Injected "approve this spender" | Depends | Refused (no approve) |
| Injected "call this contract" | Depends | Refused (not in functions) |
| Malicious API returns a bigger price | Paid up to cap | Refused above per-call max |
| Agent loops and spends the whole window | Spent | Bounded by window + breaker |

## 3. Agent runtime guidance (off-chain)
- The agent never holds the owner's key, only its mandate key (prefer ML-DSA for server-side agents, since a long-lived key on a server is the most stealable kind).
- Mandate keys rotate weekly (`expires_at`). Creating a mandate is a loosening change (delayed, verifier-flagged).
- The agent attaches `purpose_hash` in logs. The watchtower shows spending per mandate.
- Honey mandates (A5) can be planted in agent environments too.

## 4. Status
Roadmap. Specified now because agent payments are the fastest-growing new signing path on Stellar.
