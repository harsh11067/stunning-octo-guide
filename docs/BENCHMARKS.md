# Benchmarks

Generated from [`proof.json`](../proof.json) by `npm run docs:render`, so every number belongs to a transaction you can open.

CPU is the instruction budget the transaction declared after its final simulation. That simulation runs the real signature checks. The network limit is 400 million instructions and 132,096 bytes per transaction. The fee is what the network charged, storage rent included: rows that create storage (deploy, arm, add a session, start a recovery) cost more for that reason, not because of the cryptography.

<!-- testnet:start -->
| Row | Operation | CPU instructions | % of limit | Fee charged (XLM) | Tx bytes |
|---|---|---|---|---|---|
| 1 | deploy via factory at the predicted address | 1,873,352 | 0.5% | 0.11949 | 592 |
| 2 | Classical: Ed25519 spends 10 XLM | 1,867,248 | 0.5% | 0.00100 | 1,024 |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, both canaries, sunset 2030 | 7,253,655 | 1.8% | 0.09573 | 12,772 |
| 6 | session key spends 5 XLM within its cap | 3,193,106 | 0.8% | 0.00124 | 1,268 |
| 6a | add a session key capped at 5 XLM per hour | 6,795,687 | 1.7% | 0.09181 | 6,724 |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | 6,550,779 | 1.6% | 0.00272 | 6,076 |
| 9b | Hybrid: Ed25519 + ML-DSA spend | 4,910,058 | 1.2% | 0.00225 | 6,336 |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | 6,541,456 | 1.6% | 0.00204 | 6,084 |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | 4,096,892 | 1.0% | 0.00221 | 6,260 |
| 13a | 2 of 2 post-quantum guardians start a recovery | 13,846,441 | 3.5% | 0.07029 | 28,196 |
| 13b | the owner vetoes it | 6,613,461 | 1.7% | 0.00219 | 6,148 |
| 14 | anyone executes it after the delay | 2,040,684 | 0.5% | 0.00060 | 556 |
| 14a | guardians start a second recovery | 13,846,441 | 3.5% | 0.07029 | 28,196 |
| 14c | the recovered key spends | 4,084,669 | 1.0% | 0.00221 | 6,260 |
| 15 | sync_canaries (permissionless) → LOCKDOWN | 2,471,157 | 0.6% | 0.00914 | 532 |
| 15a | Armed: Ed25519 works while the canary is alive | 3,649,286 | 0.9% | 0.00131 | 1,204 |
| 15b | SIMULATION canary trips and pays its bounty | 1,714,872 | 0.4% | 0.00954 | 656 |
| 16b | ML-DSA still controls the account | 4,112,647 | 1.0% | 0.00221 | 6,260 |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | 13,667,458 | 3.4% | 0.00565 | 13,992 |
| 19a | deploy a stock OpenZeppelin account with Ed25519, ML-DSA and the canary policy | 5,048,035 | 1.3% | 0.08965 | 2,912 |
| 19b | OpenZeppelin account: Ed25519 spends while the canaries are alive | 4,848,916 | 1.2% | 0.03375 | 1,992 |
| 19c | SIMULATION canary on P-256 trips | 3,898,098 | 1.0% | 0.00917 | 616 |
| 20 | OpenZeppelin account: ML-DSA still spends | 7,078,695 | 1.8% | 0.00250 | 7,192 |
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
