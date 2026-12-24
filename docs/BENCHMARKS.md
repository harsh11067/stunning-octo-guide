# Benchmarks

Generated from [`proof.json`](../proof.json) by `npm run docs:render`, so every number belongs to a transaction you can open.

CPU is the instruction budget the transaction declared after its final simulation. That simulation runs the real signature checks. The network limit is 400 million instructions and 132,096 bytes per transaction. The fee is what the network charged, storage rent included: rows that create storage (deploy, arm, add a session, start a recovery) cost more for that reason, not because of the cryptography.

<!-- testnet:start -->
| Row | Operation | CPU instructions | % of limit | Fee charged (XLM) | Tx bytes |
|---|---|---|---|---|---|
| 1 | deploy via factory at the predicted address | 1,872,277 | 0.5% | 0.08672 | 592 |
| 2 | Classical: Ed25519 spends 10 XLM | 1,867,248 | 0.5% | 0.00100 | 1,024 |
| 3 | ARM: commit ML-DSA-65 key with proof of possession, canary, sunset 2030 | 6,720,405 | 1.7% | 0.08902 | 12,644 |
| 6 | session key spends 5 XLM within its cap | 2,665,073 | 0.7% | 0.00121 | 1,220 |
| 6a | add a session key capped at 5 XLM per hour | 6,266,973 | 1.6% | 0.09178 | 6,676 |
| 8 | begin migration with Ed25519 + ML-DSA → Hybrid | 6,021,926 | 1.5% | 0.00269 | 6,028 |
| 9b | Hybrid: Ed25519 + ML-DSA spend | 4,908,066 | 1.2% | 0.00225 | 6,336 |
| 10 | finalize → PostQuantum, Ed25519 key deleted on chain | 6,012,605 | 1.5% | 0.00201 | 6,036 |
| 12a | PostQuantum: ML-DSA-65 spends 1 XLM | 4,094,901 | 1.0% | 0.00221 | 6,260 |
| 13a | 2 of 2 post-quantum guardians start a recovery | 13,308,948 | 3.3% | 0.07026 | 28,148 |
| 13b | the owner vetoes it | 6,084,407 | 1.5% | 0.00216 | 6,100 |
| 14 | anyone executes it after the delay | 1,513,929 | 0.4% | 0.00057 | 508 |
| 14a | guardians start a second recovery | 13,308,948 | 3.3% | 0.07026 | 28,148 |
| 14c | the recovered key spends | 4,082,677 | 1.0% | 0.00221 | 6,260 |
| 15 | sync_canaries (permissionless) → LOCKDOWN | 1,924,288 | 0.5% | 0.00911 | 484 |
| 15a | Armed: Ed25519 works while the canary is alive | 3,100,041 | 0.8% | 0.00128 | 1,156 |
| 15b | SIMULATION canary trips and pays its bounty | 1,694,983 | 0.4% | 0.00954 | 656 |
| 16b | ML-DSA still controls the account | 4,110,656 | 1.0% | 0.00221 | 6,260 |
| 18a | break-glass: WOTS signature installs a new PQ key and sheet | 13,523,014 | 3.4% | 0.00563 | 13,944 |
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
