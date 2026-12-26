# Benchmarks

Generated from [`proof.json`](../proof.json) by `npm run docs:render`, so every number belongs to a transaction you can open.

CPU is the instruction budget the transaction declared after its final simulation. That simulation runs the real signature checks. The network limit is 400 million instructions and 132,096 bytes per transaction. The fee is what the network charged, storage rent included: rows that create storage (deploy, arm, add a session, start a recovery) cost more for that reason, not because of the cryptography.

<!-- testnet:start -->
| Row | Operation | CPU instructions | % of limit | Fee charged (XLM) | Tx bytes |
|---|---|---|---|---|---|
| 1 | deploy via factory at the predicted address | 1,872,277 | 0.5% | 0.08672 | 592 |
| 2 | Classical: Ed25519 spends 10 XLM | 1,867,248 | 0.5% | 0.00100 | 1,024 |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, both canaries, sunset 2030 | 7,254,227 | 1.8% | 0.09573 | 12,772 |
| 6 | session key spends 5 XLM within its cap | 3,193,574 | 0.8% | 0.00124 | 1,268 |
| 6a | add a session key capped at 5 XLM per hour | 6,796,155 | 1.7% | 0.09181 | 6,724 |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | 6,550,571 | 1.6% | 0.00272 | 6,076 |
| 9b | Hybrid: Ed25519 + ML-DSA spend | 4,910,058 | 1.2% | 0.00225 | 6,336 |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | 6,541,248 | 1.6% | 0.00204 | 6,084 |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | 4,096,892 | 1.0% | 0.00221 | 6,260 |
| 13a | 2 of 2 post-quantum guardians start a recovery | 13,846,285 | 3.5% | 0.07029 | 28,196 |
| 13b | the owner vetoes it | 6,613,461 | 1.7% | 0.00219 | 6,148 |
| 14 | anyone executes it after the delay | 2,040,684 | 0.5% | 0.00060 | 556 |
| 14a | guardians start a second recovery | 13,846,285 | 3.5% | 0.07029 | 28,196 |
| 14c | the recovered key spends | 4,084,669 | 1.0% | 0.00221 | 6,260 |
| 15 | sync_canaries (permissionless) → LOCKDOWN | 2,471,209 | 0.6% | 0.00914 | 532 |
| 15a | Armed: Ed25519 works while the canary is alive | 3,649,130 | 0.9% | 0.00131 | 1,204 |
| 15b | SIMULATION canary trips and pays its bounty | 1,714,872 | 0.4% | 0.00954 | 656 |
| 16b | ML-DSA still controls the account | 4,112,647 | 1.0% | 0.00221 | 6,260 |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | 13,475,188 | 3.4% | 0.00564 | 13,992 |
| 19a | deploy a stock OpenZeppelin account with Ed25519, ML-DSA and the canary policy | 5,046,059 | 1.3% | 0.08965 | 2,912 |
| 19b | OpenZeppelin account: Ed25519 spends while the canaries are alive | 4,848,799 | 1.2% | 0.03375 | 1,992 |
| 19c | SIMULATION canary on P-256 trips | 3,898,098 | 1.0% | 0.00917 | 616 |
| 20 | OpenZeppelin account: ML-DSA still spends | 7,078,578 | 1.8% | 0.00250 | 7,192 |
| 35 | a hot account and its cold haven are born in one transaction | 13,263,712 | 3.3% | 0.71715 | 13,592 |
| 35a | the Ed25519 key pays 10 XLM at once, from the instant budget of 100 a day | 3,832,052 | 1.0% | 0.00137 | 1,240 |
| 37 | the thief queues 600 XLM instead, for everyone to see | 4,932,493 | 1.2% | 0.08801 | 1,352 |
| 39 | the owner calls it off with ML-DSA | 7,172,860 | 1.8% | 0.01869 | 6,372 |
| 40a | the owner queues 200 XLM | 6,131,233 | 1.5% | 0.07303 | 6,448 |
| 40b | after the delay anyone can execute the owner's payment | 1,747,167 | 0.4% | 0.00098 | 828 |
| 42 | two guardians call it off | 4,965,877 | 1.2% | 0.00205 | 2,396 |
| 42a | a thief with BOTH keys proposes it: it has to wait 14 days | 7,871,841 | 2.0% | 0.05172 | 6,416 |
| 43 | the helper moves everything to the haven, the only place it can | 3,649,712 | 0.9% | 0.01087 | 1,404 |
| 44a | the owner voids every signature made so far | 6,751,682 | 1.7% | 0.00211 | 6,132 |
| 47a | one guardian freezes the account | 3,615,238 | 0.9% | 0.03334 | 1,324 |
| 48 | the freeze ends by itself, and the owner pays | 4,981,432 | 1.2% | 0.00252 | 6,344 |
| 49 | 3.0.0 goes live: the followers A and B switch in one ledger, pinned C doesn't | 1,222,566 | 0.3% | 0.00675 | 628 |
| 49a | a release registry whose council is three post-quantum accounts | 4,443,943 | 1.1% | 0.20742 | 1,488 |
| 49b | release 3.0.0 is audited, soaked on the canary ring, and scheduled with 14 days' notice | 1,295,996 | 0.3% | 0.00135 | 876 |
| 50 | anyone has the strict account B pin itself in time | 2,967,647 | 0.7% | 0.00065 | 808 |
| 50a | a hacked council schedules 3.1.0, which drops the instant budget. No auditor approved it | 1,308,230 | 0.3% | 0.00136 | 876 |
| 50b | 3.1.0 goes live: only A runs it | 1,507,067 | 0.4% | 0.00093 | 708 |
| 52 | two council members roll back: A is on 3.0.0 again, at once | 9,552,673 | 2.4% | 0.00404 | 12,236 |
| 53a | the full council revokes the evil code for good | 13,175,748 | 3.3% | 0.00644 | 18,072 |
| 55a | a thief has the ML-DSA key and queues 900 XLM: two guardians call it off | 4,915,305 | 1.2% | 0.01818 | 2,396 |
| 55b | the guardians start replacing the stolen key | 8,678,846 | 2.2% | 0.07689 | 18,372 |
| 55c | the thief, who has both keys, vetoes that. The account is now contested | 7,688,951 | 1.9% | 0.00232 | 6,232 |
| 55d | but a stranger may send the money to the haven | 2,741,482 | 0.7% | 0.01038 | 836 |
| 56 | the printed break-glass sheet ends the dispute with a new key | 15,645,159 | 3.9% | 0.00607 | 14,228 |
| 57 | the owner puts the incident on record | 5,212,631 | 1.3% | 0.13072 | 7,028 |
| 58 | the owner turns on two-key mode. It makes the account safer, so it counts at once | 7,694,319 | 1.9% | 0.00218 | 6,272 |
| 58b | the thief queues 600 XLM. Nobody is watching, and nobody answers | 4,933,249 | 1.2% | 0.08801 | 1,352 |
| 59 | the owner queues 200 XLM | 6,226,560 | 1.6% | 0.07305 | 6,448 |
| 59b | two guardians confirm the owner's payment | 4,919,562 | 1.2% | 0.00180 | 2,244 |
| 59c | the confirmed payment leaves | 1,880,260 | 0.5% | 0.00100 | 828 |
| 60 | a thief with BOTH keys turns two-key mode off: it has to wait 14 days | 7,852,624 | 2.0% | 0.06182 | 6,344 |
| 60a | which leaves the guardians two weeks to call it off | 5,096,177 | 1.3% | 0.00207 | 2,396 |
| 61 | an ordinary G… account boards the Lifeboat: one signature, and its money stays where it is | 2,610,706 | 0.7% | 0.19238 | 2,388 |
| 63 | SIMULATION: somebody forges an Ed25519 signature, and a canary trips | 1,544,123 | 0.4% | 0.00910 | 616 |
| 64 | the owner is asleep. A stranger carries everything to the owner's haven, and earns 0.5% | 2,620,048 | 0.7% | 0.01074 | 1,280 |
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
