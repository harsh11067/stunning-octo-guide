# Version 2: assume the key is already stolen

These are the design documents of version 2, written before the code. This page says what became of them. Where a document and this page disagree, this page and the code are right.

| Read | For |
|---|---|
| [VISION](./VISION.md) | Why an account should survive the theft of its keys |
| [RESCUE](./RESCUE.md) | The queue, the haven, the ladder of keys, freezes, disputes |
| [RELEASE-GUARD](./RELEASE-GUARD.md) | Upgrades that every account may refuse |
| [ARCHITECTURE-V2](./ARCHITECTURE-V2.md) | Types, storage and functions as planned |
| [THREAT-MODEL-V2](./THREAT-MODEL-V2.md) | Attackers, threats and invariants |
| [STELLAR-INTEGRATIONS](./STELLAR-INTEGRATIONS.md) | Every CAP and SEP considered |
| [TESTS-V2](./TESTS-V2.md), [PLAN-V2](./PLAN-V2.md) | The test plan and the order of work |
| [SEP-DRAFT](./SEP-DRAFT-compromise-attestation.md) | A proposed standard for reporting a theft on chain. Not submitted anywhere yet |
| [TEACH-V2](./TEACH-V2.md) | The ideas from first principles |

## What is built, and runs on testnet

| Part | Where |
|---|---|
| Instant budget, queue, haven, sweep, ladder of keys, freezes, disputes, epochs and expiring signatures, guardian recovery, break-glass | `contracts/quanta-account-v2` |
| An account and its haven in one transaction, pinned or following | `contracts/quanta-factory-v2` |
| Release registry on CAP-85: council of post-quantum accounts, soak, notice, rollback, revocation | `contracts/release-registry` |
| Accounts that pin themselves when a release breaks their rules | `pin_if_policy_violated` |
| On-chain theft reports that a stolen Ed25519 key can't file | `contracts/incident-registry` |
| Differential Authorization Replay: the same 19,696 requests put to the old and the new code | `tools/dar`, `scripts/release-dossier.sh`, `releases/` |
| Sentinel: fixed rules that freeze, rescue or pin | `packages/watchtower` |
| Two-key mode: an unknown address gets money only if two different keys agree | `contracts/quanta-account-v2`, `Change::TwoKeys`, `confirm` |
| Lifeboat for ordinary accounts, not in the plan | `contracts/lifeboat`, [LIFEBOAT.md](../LIFEBOAT.md) |
| A backup watchtower that runs without our computers | `.github/workflows/watchtower.yml` |
| Dormancy plans for ordinary accounts (CAP-21) | `packages/sdk/src/dormancy.ts` |
| Security stages, computed by the account itself | `security_stage` |
| Rescue and Releases pages, dormancy plans on the Recovery page | `app` |

## What is not built

| Part | Why |
|---|---|
| Shield mode for G accounts | Needs CAP-72, which is a draft without a protocol version. The [Lifeboat](../LIFEBOAT.md) is what is possible without it |
| `require_external_auth`, native custom payloads | CAP-89 and CAP-90 are drafts. Our envelope does the job inside the contract |
| Moving a v1 account to v2 in place | v1 has no upgrade function, on purpose. Its owner moves the balance to a new account |
| Guardian quorums in one entry (CAP-71), guardians checked with CAP-68 | Not started |
| A learned model in the Sentinel | It has rules only |
| Sign-in to anchors (SEP-45), e-mail guardians (SEP-30), a queue policy for OpenZeppelin accounts | Not started |
| CI attestations (SEP-55) and an independent rebuild (SEP-58) of a release | The fields exist in every release and are zero in the drill |

## Where the build differs from the plan

The reasons are in [DECISIONS](../DECISIONS.md), 16 to 34. The proof rows are numbered as in the plan, but some were split or renamed. [PROOF.md](../PROOF.md) has the real list.
