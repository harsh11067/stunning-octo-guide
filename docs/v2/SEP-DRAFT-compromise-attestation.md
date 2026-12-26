## Preamble

```
SEP: To be assigned
Title: Compromise Attestation for Smart Accounts
Author: @harsh11067
Track: Standard
Status: Draft (pre-submission, for discussion)
Created: 2026-12-26
Discussion: (to open on stellar-protocol GitHub Discussions)
Version: 0.1.0
```

## Simple Summary
A standard, on-chain way for a smart account to declare "my account was compromised since ledger L; these transactions are disputed", signed by a part of the account that a thief holding only hot keys can't control. Issuers, anchors, exchanges and wallets can then react to evidence in a consistent way.

## Motivation
When a Stellar account is drained, the owner's only recourse today is to email issuers, anchors and exchanges one by one, with screenshots, hoping someone acts before funds move again. There is no machine-readable, verifiable signal that:
- comes from the legitimate owner (not from the thief, who also holds a valid key), and
- identifies exactly which transactions are disputed.

Smart accounts with tiered keys (e.g. a cold recovery key or a guardian quorum) *can* produce such a signal. Issuers with `AUTH_CLAWBACK_ENABLED` (the SAC supports clawback, including on contract balances), regulated anchors (SEP-6/24) and exchanges already have the power to act. They lack a standard input.

## Abstract
This SEP defines:
1. An `incident-registry` contract interface with `file`, `withdraw`, `resolve`, `appeal` and query functions.
2. An `Incident` data structure.
3. Authorization requirements: the filing account must authorize the call, and the account itself is responsible for requiring a **non-hot authority** (defined by the account, declared via SEP-47 interface discovery).
4. Consumer guidance (non-normative): how issuers, anchors and exchanges may use incidents.

## Specification

### Data
```rust
#[contracttype] pub enum IncidentStatus { Open, Withdrawn, Resolved }

#[contracttype] pub struct Incident {
    pub account: Address,
    pub authority: Symbol,                    // account-defined, e.g. "owner_pq", "guardians", "breakglass"
    pub compromised_since_ledger: u32,
    pub disputed_txs: Vec<BytesN<32>>,        // transaction hashes
    pub disputed_destinations: Vec<Address>,  // recipients of disputed funds (not an accusation)
    pub evidence_uri: String,
    pub evidence_hash: BytesN<32>,
    pub filed_at_ledger: u32,
    pub status: IncidentStatus,
}
```

### Interface
```rust
fn file(env, account: Address, incident: Incident) -> u64;      // account.require_auth()
fn withdraw(env, id: u64);                                       // account.require_auth()
fn resolve(env, id: u64, note: String);                          // account.require_auth()
fn appeal(env, id: u64, party: Address, statement_uri: String, statement_hash: BytesN<32>); // party.require_auth(); party ∈ disputed_destinations
fn incident(env, id: u64) -> Incident;
fn incidents_of(env, account: Address) -> Vec<u64>;
fn disputed(env, tx_hash: BytesN<32>) -> Vec<u64>;
fn appeals(env, id: u64) -> Vec<(Address, String, BytesN<32>)>;
```
The registry has no admin and is not upgradeable.

### Account requirements
An account that claims support (SEP-47: `SEP-xx-incident`) MUST require, in its own `__check_auth`, that calls to `file` are authorized by an authority it does not grant to hot keys (session or daily keys). The account documents which authorities qualify in its contract meta (SEP-46). Consumers SHOULD treat incidents from accounts without such a declaration as unverified.

### Events
`("incident","filed", account, id)`, `("incident","withdrawn", id)`, `("incident","resolved", id)`, `("incident","appeal", id, party)`.

## Consumer guidance (non-normative)
- **Issuers with clawback:** an open incident is a reason to investigate disputed balances, not an automatic clawback.
- **Anchors and exchanges:** may hold crediting of deposits whose funding traces to a disputed transaction, pending review.
- **Wallets:** may warn users before sending to an address listed in `disputed_destinations`, showing the appeal status.
- Incidents are claims by one party. Consumers must allow appeals and must not treat listings as findings of wrongdoing.

## Security Concerns
- **Thief filing false incidents:** prevented by the non-hot authority requirement. A thief holding cold authority is indistinguishable from the owner.
- **Owner filing false incidents to reverse a legitimate payment** (e.g. after receiving goods): consumers must weigh evidence and appeals. The SEP gives no automatic remedy.
- **Privacy:** incidents are public. Evidence should be referenced by hash, with sensitive material shared off-chain on request.
- **Not post-quantum by itself:** the guarantee is only as strong as the account's authority. Accounts using ML-DSA or hash-based authorities give post-quantum attestations.

## Reference implementation
QuantaSwitch v2 `incident-registry` (planned for Feb 2027), with the QuantaSwitch account requiring Owner (ML-DSA), a guardian quorum or break-glass authority.
