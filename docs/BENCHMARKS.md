# Benchmarks

Generated from [`proof.json`](../proof.json) by `npm run docs:render`, so every number belongs to a transaction you can open.

CPU is the instruction budget the transaction declared after its final simulation. That simulation runs the real signature checks. The network limit is 400 million instructions and 132,096 bytes per transaction. The fee is what the network charged, storage rent included: rows that create storage (deploy, arm, add a session, start a recovery) cost more for that reason, not because of the cryptography.

<!-- testnet:start -->
| Row | Operation | CPU instructions | % of limit | Fee charged (XLM) | Tx bytes |
|---|---|---|---|---|---|
| 1 | deploy via factory at the predicted address | 1,873,421 | 0.5% | 0.08672 | 592 |
| 2 | Classical: Ed25519 spends 10 XLM | 1,867,248 | 0.5% | 0.00100 | 1,024 |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, both canaries, sunset 2030 | 7,253,655 | 1.8% | 0.09573 | 12,772 |
| 6 | session key spends 5 XLM within its cap | 3,193,106 | 0.8% | 0.00124 | 1,268 |
| 6a | add a session key capped at 5 XLM per hour | 6,795,687 | 1.7% | 0.09181 | 6,724 |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | 6,550,779 | 1.6% | 0.00272 | 6,076 |
| 9b | Hybrid: Ed25519 + ML-DSA spend | 4,910,058 | 1.2% | 0.00225 | 6,336 |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | 6,541,456 | 1.6% | 0.00204 | 6,084 |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | 4,096,892 | 1.0% | 0.00221 | 6,260 |
| 13a | 2 of 2 post-quantum guardians start a recovery | 13,844,569 | 3.5% | 0.07029 | 28,196 |
| 13b | the owner vetoes it | 6,614,033 | 1.7% | 0.00219 | 6,148 |
| 14 | anyone executes it after the delay | 2,040,944 | 0.5% | 0.00060 | 556 |
| 14a | guardians start a second recovery | 13,844,569 | 3.5% | 0.07029 | 28,196 |
| 14c | the recovered key spends | 4,088,725 | 1.0% | 0.00221 | 6,260 |
| 15 | sync_canaries (permissionless) → LOCKDOWN | 2,471,209 | 0.6% | 0.00914 | 532 |
| 15a | Armed: Ed25519 works while the canary is alive | 3,649,130 | 0.9% | 0.00131 | 1,204 |
| 15b | SIMULATION canary trips and pays its bounty | 1,714,872 | 0.4% | 0.00954 | 656 |
| 16b | ML-DSA still controls the account | 4,112,647 | 1.0% | 0.00221 | 6,260 |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | 13,475,188 | 3.4% | 0.00564 | 13,992 |
| 19a | deploy a stock OpenZeppelin account with Ed25519, ML-DSA and the canary policy | 5,047,721 | 1.3% | 0.08965 | 2,912 |
| 19b | OpenZeppelin account: Ed25519 spends while the canaries are alive | 4,839,814 | 1.2% | 0.03375 | 1,992 |
| 19c | SIMULATION canary on P-256 trips | 3,898,098 | 1.0% | 0.00917 | 616 |
| 20 | OpenZeppelin account: ML-DSA still spends | 7,070,411 | 1.8% | 0.00250 | 7,192 |
| 35 | a hot account and its cold haven are born in one transaction | 12,946,620 | 3.2% | 0.71714 | 13,592 |
| 35a | the Ed25519 key pays 10 XLM at once, from the instant budget of 100 a day | 3,568,717 | 0.9% | 0.00136 | 1,240 |
| 37 | the thief queues 600 XLM instead, for everyone to see | 4,551,344 | 1.1% | 0.08800 | 1,352 |
| 39 | the owner calls it off with ML-DSA | 6,768,129 | 1.7% | 0.01854 | 6,292 |
| 40a | the owner queues 200 XLM | 5,742,839 | 1.4% | 0.07302 | 6,448 |
| 40b | after the delay anyone can execute the owner's payment | 1,465,082 | 0.4% | 0.00080 | 636 |
| 42 | two guardians call it off | 4,723,934 | 1.2% | 0.00190 | 2,316 |
| 42a | a thief with BOTH keys proposes it: it has to wait 14 days | 7,491,568 | 1.9% | 0.05171 | 6,416 |
| 43 | the helper moves everything to the haven, the only place it can | 3,559,559 | 0.9% | 0.01087 | 1,404 |
| 44a | the owner voids every signature made so far | 6,445,836 | 1.6% | 0.00210 | 6,132 |
| 47a | one guardian freezes the account | 3,473,900 | 0.9% | 0.03333 | 1,324 |
| 48 | the freeze ends by itself, and the owner pays | 4,717,037 | 1.2% | 0.00251 | 6,344 |
| 49 | 2.1.0 goes live: the followers A and B switch in one ledger, pinned C doesn't | 1,214,038 | 0.3% | 0.00675 | 628 |
| 49a | a release registry whose council is three post-quantum accounts | 4,441,974 | 1.1% | 0.20742 | 1,488 |
| 49b | release 2.1.0 is audited, soaked on the canary ring, and scheduled with 14 days' notice | 1,296,530 | 0.3% | 0.00135 | 876 |
| 50 | anyone has the strict account B pin itself in time | 2,882,918 | 0.7% | 0.00065 | 808 |
| 50a | a hacked council schedules 2.2.0, which drops the instant budget. No auditor approved it | 1,308,785 | 0.3% | 0.00136 | 876 |
| 50b | 2.2.0 goes live: only A runs it | 1,497,946 | 0.4% | 0.00093 | 708 |
| 52 | two council members roll back: A is on 2.1.0 again, at once | 9,544,243 | 2.4% | 0.00404 | 12,236 |
| 53a | the full council revokes the evil code for good | 13,175,592 | 3.3% | 0.00644 | 18,072 |
| 55a | a thief has the ML-DSA key and queues 900 XLM: two guardians call it off | 4,676,407 | 1.2% | 0.01803 | 2,316 |
| 55b | the guardians start replacing the stolen key | 8,501,389 | 2.1% | 0.07688 | 18,372 |
| 55c | the thief, who has both keys, vetoes that. The account is now contested | 7,363,962 | 1.8% | 0.00231 | 6,232 |
| 55d | but a stranger may send the money to the haven | 2,656,518 | 0.7% | 0.01038 | 836 |
| 56 | the printed break-glass sheet ends the dispute with a new key | 14,394,985 | 3.6% | 0.00603 | 14,228 |
| 57 | the owner puts the incident on record | 4,983,408 | 1.2% | 0.15450 | 7,028 |
| 58 | the owner turns on two-key mode. It makes the account safer, so it counts at once | 7,345,361 | 1.8% | 0.00217 | 6,272 |
| 58b | the thief queues 600 XLM. Nobody is watching, and nobody answers | 4,552,100 | 1.1% | 0.08800 | 1,352 |
| 59 | the owner queues 200 XLM | 5,838,742 | 1.5% | 0.07304 | 6,448 |
| 59b | two guardians confirm the owner's payment | 4,743,363 | 1.2% | 0.00179 | 2,244 |
| 59c | the confirmed payment leaves | 1,591,841 | 0.4% | 0.00083 | 636 |
| 60 | a thief with BOTH keys turns two-key mode off: it has to wait 14 days | 7,472,583 | 1.9% | 0.06181 | 6,344 |
| 60a | which leaves the guardians two weeks to call it off | 4,848,324 | 1.2% | 0.00192 | 2,316 |
| 61 | an ordinary G… account boards the Lifeboat: one signature, and its money stays where it is | 2,613,483 | 0.7% | 0.19238 | 2,388 |
| 63 | SIMULATION: somebody forges an Ed25519 signature, and a canary trips | 1,544,123 | 0.4% | 0.00910 | 616 |
| 64 | the owner is asleep. A stranger carries everything to the owner's haven, and earns 0.5% | 2,620,410 | 0.7% | 0.01074 | 1,280 |
| 65 | another ordinary account boards, with a crew of two friends | 2,103,286 | 0.5% | 0.18233 | 2,260 |
| 65a | it loses its key, and both friends call distress | 1,606,455 | 0.4% | 0.03409 | 1,460 |
| 65b | its money moves to its haven. For a distress call nobody earns anything | 2,012,795 | 0.5% | 0.00101 | 1,308 |
<!-- testnet:end -->

## What it means

- An ML-DSA-65 payment costs about 2.2 times the CPU of an Ed25519 payment from the same contract, and stays near 1% of the limit.
- Its real cost is size: a 1,952-byte public key and a 3,309-byte signature in every transaction.
- The heaviest operations are a recovery started by two post-quantum guardians (three ML-DSA checks) and break-glass (about 500 SHA-256 calls on average, plus one ML-DSA check).

## By algorithm

Measured with `cargo test` against the compiled wasm, `__check_auth` and a token transfer included:

| Signature | CPU instructions |
|---|---|
| Ed25519, Classical phase | 1.66 M |
| ML-DSA-44 | 2.63 M |
| ML-DSA-65 (default) | 3.64 M |
| ML-DSA-87 | 5.26 M |
| Ed25519 + ML-DSA-65 | 4.39 M |
