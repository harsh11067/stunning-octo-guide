# QuantaSwitch v2 — STELLAR-INTEGRATIONS.md

Each Stellar capability QuantaSwitch v2 uses, why it's load-bearing (not decoration), and its status. Statuses come from the `stellar-protocol` repository as of Dec 26, 2026. **Final** = in the protocol at the version shown. **Draft** = designed for, not yet usable on testnet.

---

## 1. Capability map

| Capability | Status | What QuantaSwitch does with it | Where |
|---|---|---|---|
| **CAP-87** ML-DSA host functions (44/65/87) | Implemented, P30 | Owner keys, council approvals, PQ guardians, haven keys | v1 core |
| **CAP-85** Externally managed executables | Final, P28 | Release rings: one registry-owned reference upgrades every following account atomically; accounts pin/follow freely | `RELEASE-GUARD.md` |
| **CAP-68** `get_address_executable` | Final, P23 | Verified guardians, haven and council members: check that an address really runs approved QuantaSwitch code (resolves CAP-85 refs to the current wasm) | `RESCUE.md §7.2` |
| **CAP-71-01** Authentication delegation for custom accounts | Final, P27 | Guardian quorums, council approvals and org vaults in **one** authorization entry, nested to any depth (`delegate_account_auth`) | recovery, registry |
| **CAP-71-02** Address-bound credentials (`ADDRESS_V2`) | Final, P27 | The SDK signs address-bound payloads: defence in depth against cross-account confusion | SDK |
| **CAP-88** Millisecond close times | Implemented, P30 | Why every v2 delay is **dual-clock**: several ledgers can close within one second, so ledger counts alone shrink in wall time | all delays |
| **CAP-67** Unified asset events | Final, P23 | Classic payments emit SAC-style events → the watchtower detects **G-account** compromises with the same pipeline as contract accounts | Legacy Shield |
| **CAP-21** Transaction preconditions (`minSeqAge`, `minSeqLedgerGap`, `ledgerBounds`) | Final, P19 | **Dormancy Plans:** pre-signed evacuations that become valid only after N months of inactivity; any activity voids them | Legacy Shield |
| **CAP-78** Bounded TTL extensions | Final, P26 | The TTL keeper extends account instances, queue items, registry tags and the referenced wasm without overpaying | keeper |
| **CAP-77** Freeze ledger entries via network config | Final, P26 | Context, not a dependency: validators can freeze entries for corruption/vulnerability recovery. Our incident format is the kind of evidence such processes need | `RESCUE.md §9` |
| **CAP-73** SAC can create G-account balances | Final, P26 | `sweep_to_haven` works when the haven is a hardware-wallet G-account | vault |
| **CAP-84** Muxed contract addresses (W…) | Implemented, P30 | Exchange withdrawals to a QuantaSwitch account carry a deposit id (W-address), so no memo hacks. Allowlisted destinations can be W-addresses | vault allowlist, Radar |
| **CAP-72** Contract signers for G-accounts | **Draft** | **Shield mode:** QuantaSwitch becomes a delegated signer of a G-account, which gains the vault, ladder and ML-DSA without moving funds | `RESCUE.md §10.3` |
| **CAP-89** `require_external_auth` | **Draft (P31)** | Admin/loosening functions will require external authorization, so no contract up the call stack can satisfy them via invoker auth | future hardening |
| **CAP-90** Custom signature payload for account contracts | **Draft (P31)** | Native home for `{epoch, expires_at, intent}`. Until then, the v2 envelope binds them in the contract-verified message | `RESCUE.md §4` |
| **CAP-91** Keyed transaction signatures | **Draft** | Stops new Ed25519 signed-payload signers. Legacy Shield avoids designs that depend on them | Legacy Shield |
| **CAP-74/75/80** BN254, Poseidon | Final, P25/26 | **Deliberately not used in the security path.** BN254 pairings are broken by Shor (SDF's quantum plan says so). Poseidon is fine, but SHA-256 is simpler for commitments | — |
| **SEP-45** Web auth for contract accounts | Draft | **Post-quantum sign-in** to anchors (KYC with SEP-12, deposits/withdrawals with SEP-24/6) | app, reference server |
| **SEP-30** Account recovery (multi-party) | Draft | Web2-friendly guardian votes (email/phone), capped so they can never reach quorum alone; refused after Q-Day | `RESCUE.md §7.3` |
| **SEP-46** Contract meta | Active | Source repo, commit and toolchain embedded in every release wasm | Release Guard |
| **SEP-47** Interface discovery | Draft | Accounts declare the SEPs they implement (45, 46, 48, 55, 58), so wallets can detect capabilities | all contracts |
| **SEP-48** Contract interface specification | Active | Spec diff between releases is part of `ReleaseMeta` | Release Guard |
| **SEP-49** Upgradeable contracts (guidelines) | Draft | We follow its timelock + multisig + migration guidance, and go further (exit window, PQ council, DAR, self-pinning) | Release Guard |
| **SEP-53** Sign and verify messages | Final | Off-chain attestations (guardian invites, incident evidence) for Ed25519 keys. We propose a PQ profile with the same format and an ML-DSA context | SDK |
| **SEP-55** Contract build verification (CI attestations) | Draft | "CI built these bytes" evidence in every release | Release Guard |
| **SEP-58** Build reproducibility | Draft | "An independent party rebuilt the same bytes" evidence in every release | Release Guard |
| **Stellar RPC** (`getEvents`, `getLedgerEntries`, `simulateTransaction`, `getHealth`) | Live | Watchtower gap-aware ingestion, re-simulation after ML-DSA signing (v1), state reconciliation | services |
| **Galexie / Hubble** (BigQuery `crypto-stellar`) | Live | Exposure Index (v1); DAR corpus assembly; fleet Security Stage statistics | tools |
| **Fee bumps** (CAP-15) | Final | Sponsor wraps user transactions; rescue transactions (sweep, cancel) get priority fees in a congested ledger | sponsor |
| **Sponsored reserves** (CAP-33) | Final | Onboarding: the sponsor covers reserves for a user's G-side setup (Dormancy Plan, trustlines for haven assets) | onboarding |
| **Claimable balances with predicates** | Final | An alternative haven for G-only users: evacuated funds land claimable by the owner immediately, or by heirs after a time predicate | Legacy Shield |
| **OpenZeppelin smart accounts** | Live | v1 already ships `mldsa-verifier` + `canary-policy`. v2 adds a `queue-policy` (instant budget + delayed lane) for OZ accounts | adapters |
| **Freighter (Varial) wallet** | Live | Already integrated in v1 (tested with extension 5.55.0). v2 shows clear-signing for queue/cancel/sweep | app |

---

## 2. Load-bearing integrations, with sketches

### 2.1 CAP-85: follow and pin (inside the account)
```rust
// follow: switch this instance to the registry-owned reference for a ring
fn do_follow(env: &Env, registry: &Address, ring: &String) {
    let tag = env.deployer().create_executable_tag(ring);              // CAP-85 (wrapper name to confirm)
    env.deployer().update_current_contract_executable_ref(registry, &tag);
}
// pin: freeze code at whatever wasm currently runs
fn do_pin(env: &Env) {
    let current = resolved_wasm_hash(env, &env.current_contract_address()); // CAP-68
    env.deployer().update_current_contract_wasm(current);
}
```
The update applies after the current invocation finishes (same as `update_current_contract_wasm`), so `pin_if_policy_violated` runs entirely in the old code.

### 2.2 CAP-68: verified guardian
```rust
fn verify_guardian(env: &Env, g: &Address, registry: &Address) -> bool {
    match env.get_address_executable(g) {                 // returns Wasm(hash) even for ExternalRef
        Some(AddressExecutable::Wasm(h)) => RegistryClient::new(env, registry).is_approved(&h),
        _ => false,                                       // G-accounts and unknown executables aren't "PQ guardians"
    }
}
```

### 2.3 CAP-71-01: one entry for a whole guardian quorum
```rust
// in recovery_initiate_v2, after checking reveals against commitments:
for g in revealed.iter() { env.delegate_account_auth(&g); }   // each guardian's own __check_auth runs,
                                                              // sharing the top-level payload and context
```
The client builds one `SorobanAuthorizationEntry` with nested delegate signatures (`SOROBAN_CREDENTIALS_ADDRESS_WITH_DELEGATES`). Transaction size drops sharply versus N separate entries.

### 2.4 CAP-21: Dormancy Plan (TypeScript)
```ts
const acct = await horizon.loadAccount(G);
const tx = new TransactionBuilder(acct, { fee, networkPassphrase, minAccountSequenceAge: 365 * 24 * 3600 })
  .addOperation(Operation.payment({ destination: QS_ACCOUNT_OR_HEIR, asset: Asset.native(), amount: sendable }))
  // + one op per trustline balance (planner computes exact amounts, reserves, trustline removal)
  .setTimeout(0)          // no expiry; validity comes from minSeqAge
  .build();
tx.sign(ownerKeypair);    // stored encrypted by the watchtower / heirs; re-signed after every owner activity
```

### 2.5 CAP-67: watching a classic account
```ts
rpc.getEvents({ startLedger, filters: [{ type: "contract", contractIds: [XLM_SAC],
  topics: [["AAAADwAAAAh0cmFuc2Zlcg==" /* "transfer" */, scvAddress(G), "*"]] }] })
// any unexpected outflow → alert + "move the rest now" (Radar planner) + incident draft
```

### 2.6 SEP-45: post-quantum sign-in
1. Wallet asks the anchor's SEP-45 endpoint for a challenge: authorization entries for `web_auth_verify(...)` on the anchor's web-auth contract.
2. The QuantaSwitch SDK signs the account's entry with ML-DSA (v2 envelope).
3. The anchor simulates the invocation. The account's `__check_auth` runs, and the anchor issues a JWT.
4. The user is now KYC'd and can deposit/withdraw with a **quantum-safe account**: the first full on-ramp path for PQ accounts on Stellar.

---

## 3. What we intentionally don't use, and why
- **BN254 / BLS12-381 SNARKs** in any security decision: not post-quantum (SDF's quantum plan says so explicitly).
- **Ed25519 signed-payload signers** (CAP-40) for Legacy Shield: CAP-91 (draft) proposes to stop new ones.
- **Global pause switches** controlled by the team: a central pause is a central point of failure. Freezes are per account, auto-expiring and ladder-governed.

---

## 4. Checklist before building each integration
| Integration | First check |
|---|---|
| CAP-85 | Wrapper names in soroban-sdk 30.1; a test of follow → registry activate → pin round trip in testutils |
| CAP-68 | Return type for an ExternalRef instance (resolved Wasm per the CAP) |
| CAP-71-01 | JS SDK support for `ADDRESS_WITH_DELEGATES` credentials. Otherwise build the XDR by hand |
| CAP-21 | Horizon/stellar-sdk `minAccountSequenceAge` option name; behaviour of `setTimeout(0)` with preconditions |
| CAP-67 | Exact topic layout for classic payment events in RPC |
| SEP-45 | A reference anchor/test server; otherwise ship our own minimal SEP-45 server for the demo |
