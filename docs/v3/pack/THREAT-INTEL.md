# QuantaSwitch v3 — THREAT-INTEL.md

What ten years of theft (2016–2026) teach a smart-account designer. This is the distilled version of the research report delivered on Dec 26, 2026. Figures for 2026 were still being revised at the time of writing. **V** = verified from primary or high-quality sources, **D** = disputed.

---

## 1. The one sentence

> **Since 2024, the biggest thefts end with real keys producing valid signatures for the attacker.** The key rarely leaks. The *signing path* does: the screen, the server, the vendor, the engineer.

| Incident | Loss | How the signature was obtained |
|---|---|---|
| Binance, Oct 29 2026 (V) | $6.36B (TRM) | Tampered Homebrew install → fake-interview malware → internal AI tool used to take over more engineers → container deploy token drove the **wallet signing service**. 50 pre-signed EIP-7702 authorizations. Most funds moved in ~20 min. ~$2.7B frozen |
| Bybit, Feb 21 2025 (V) | ~$1.46B | A Safe{Wallet} developer machine was compromised. Injected JavaScript fired only for Bybit's cold wallet. Hardware wallets **blind-signed** a `delegatecall` that swapped the implementation. Clean JS was restored 2 min later |
| Bitget, Sep 24 2026 (V) | $387.5M | Third-party security appliances → web shell → wallet job server. **Forged risk-control fields**, so the exchange's own signer signed |
| DMM Bitcoin, May 2024 (V) | ~$305M | Fake recruiter → a vendor (Ginco) employee's session → a legitimate transaction request was manipulated |
| Drift, Apr 2026 (V) | $285.3M | Months of social engineering; admin transactions **pre-signed weeks ahead** via durable nonces; 2-of-5 with zero timelock |
| WazirX, Jul 2024 (D) | $234.9M | Multisig signed a malicious upgrade. The two firms dispute whether it was the UI or compromised devices plus reused signatures |
| Radiant, Oct 2024 (V) | ~$50M | Malware on 3 developers' machines. Safe UI showed benign transactions while Ledgers signed `transferOwnership`. **Simulation passed** |
| BigONE, Jul 2025 (V) | >$27M | Supply chain: risk-control server logic tampered; keys not compromised |

## 2. Trends that shape the design

- **Concentration and state actors.** Chainalysis: >$10B stolen in Jan–early Dec 2026, more than double 2025's $4.34B. Suspected DPRK actors took nearly $8B in 41 attacks: 86% of service-hack losses from about 11% of incidents.
- **Speed.** The average time stolen stablecoins sat in DPRK-linked wallets fell from 1.14 days to **29 minutes** (Chainalysis 2026). Drains take 12–41 minutes (Drift, Binance, Coldcard). **Human response is structurally too slow.**
- **Initial access is a person.** Fake recruiters and coding tests, malicious Docker projects, tampered installers, Telegram impersonation, bribed support staff, phished package maintainers.
- **Pre-signed authority is the weapon of choice:** durable nonces (Drift), batches of delegations (Binance), reused signatures (WazirX), permits.
- **Silent crypto failures still happen.** A 2021 Coldcard firmware build error left seeds predictable; it was exploited in July 2026 (1,196 addresses swept in 41 minutes in the first wave; totals estimated at ~$88.6M to ~$116M).
- **Physical coercion is rising.** CertiK verified 52 wrench attacks in H1 2026 ($124.1M, 20 home invasions).
- **Phishing drainers are falling** (Scam Sniffer: 2025 losses down 83% to $83.85M), but EIP-7702 delegation phishing is new.
- **Stellar is not exempt.** BlackWallet 2018 (DNS hijack + injected script, ~670K XLM), YieldBlox on Blend (Feb 2026, oracle manipulation, ~$10–11M), Mercado Bitcoin (Nov 2026, ~6.7M XLM among the losses), SDF's 2025 state-archival bug (478 entries corrupted).

## 3. Root-cause taxonomy (the v3 basis)

| # | Failure class | Damage share | Solved? | Danger rank |
|---|---|---|---|---|
| F1 | **Signing-authority abuse:** a valid signature from a compromised pipeline, service or UI ("what you see is not what you sign") | >$9B, >$8B in 2024–26 | Largely unsolved | **1** |
| F2 | Social engineering of engineers, vendors, insiders (entry point) | Enabler of most DPRK losses | Not by training | **2 (enabler)** |
| F3 | Hot custody with instant, unbounded outflow | >$2.5B | Solved in principle, rarely deployed | 3 |
| F6 | Detection too late / laundering too fast | Multiplies everything | Unsolved | **3 (multiplier)** |
| F4 | Long-lived and pre-signed authorizations | >$6.5B as the final step | Partly | 4 |
| F5 | Threshold/verifier misconfiguration (low M-of-N, 1-of-1 verifiers) | ~$1.3B | Organizational | 5 |
| F7 | Weak randomness in keygen | ~$300M | Silent for years | 6 |
| F9 | Approvals, permits, delegation abuse | Hundreds of millions | Mitigable by design | 7 |
| F10 | Address substitution (poisoning, clipboard, lookalikes) | ≥$83.8M measured on ETH/BSC | Solvable with pinning | 8 |
| F12 | Upgrade/admin abuse | Overlaps F1 | Solvable | 9 |
| F11 | Physical coercion | Low dollars, lethal | **Hardest**: the victim *is* the authority | — |
| F8 | Supply chain of wallet software | Bybit dominates | Builds reproducible; users don't verify | (part of F1) |

## 4. QuantaSwitch v1/v2 coverage (honest)

| Attack replayed | v1 | v2 | Gap |
|---|---|---|---|
| Coincheck/Upbit/Phemex hot-key drain | Bounds | Bounds/stops | — |
| Ronin/Harmony partial key theft | Bounds | Stops below ladder threshold | — |
| Binance signing-service hijack | Bounds | Bounds | Instant budget lost; no breaker |
| Bitget/BigONE forged risk fields | — | Bounds | Server risk control still decides what's signed |
| **Bybit masked UI, owner signs with every key** | — | Bounds only via queue | **No independent view of what is signed** |
| Radiant/WazirX ownership/upgrade change | — | Stops/bounds | — |
| Drift pre-signed admin | — | Bounds via expiry | Lifetime must be short and enforced |
| Quantum Ed25519 break | Stops | Stops | — |
| **Address poisoning / npm address swap** | — | — | **No destination semantics** |
| **Drainer `approve`** | — | — | **Approvals still authorizable** |
| Wrench attack | Bounds | Bounds | Coercer can wait |
| **QuantaSwitch app/build compromised** | — | Contracts only | **Frontend can lie** |
| Coldcard-style weak keygen | — | Bounds if noticed | No entropy assurance |
| Laundering after exit | — | — | Outside the account |

**v3's mandate:** close the bold rows and turn "bounds" into "stops" where the protocol allows.

## 5. Sources (primary first)
- TRM Labs, "North Korea Steals USD 6.36 Billion From Binance": https://www.trmlabs.com/resources/blog/north-korea-steals-usd-6-36-billion-from-binance-in-the-largest-hack-in-history
- Chainalysis, crypto hacking and stolen funds 2026: https://www.chainalysis.com/blog/crypto-hacking-stolen-funds-2026/
- Halborn, Bitget hack technical analysis (Sep 2026): https://www.halborn.com/blog/post/bitget-hack-technical-analysis-september-2026
- TRM Labs, Bitget hot-wallet breach: https://www.trmlabs.com/resources/blog/bitget-loses-usd-3516-million-in-hot-wallet-breach-in-likely-north-korea-attack
- BlockSec, Bybit incident: https://blocksec.com/blog/bybit-incident-a-web2-breach-enables-the-largest-crypto-hack-in-history
- The Block, Safe developer machine compromise: https://www.theblock.co/post/343530/lazarus-appears-to-compromise-safe-developer-machine-in-lead-up-to-1-5-billion-bybit-hack-report
- Radiant Capital incident update: https://medium.com/@RadiantCapital/radiant-capital-incident-update-e56d8c23829e
- FBI attribution of DMM Bitcoin (BleepingComputer): https://www.bleepingcomputer.com/news/security/fbi-links-north-korean-hackers-to-308-million-crypto-heist/
- Coinbase Form 8-K (May 14, 2025): https://www.sec.gov/Archives/edgar/data/1679788/000167978825000094/coin-20250514.htm
- Tsuchiya et al., "Blockchain Address Poisoning", USENIX Security 2025: https://www.usenix.org/conference/usenixsecurity25/presentation/tsuchiya
- Scam Sniffer 2025 phishing report: https://drops.scamsniffer.io/scam-sniffer-2025-crypto-phishing-losses-fall-83-to-84-million/
- Coldcard flaw (The Hacker News): https://thehackernews.com/2026/08/coldcard-hardware-wallet-flaw-linked-to.html
- Halborn, KelpDAO hack: https://www.halborn.com/blog/post/explained-the-kelp-dao-hack-april-2026
- Rekt, YieldBlox: https://rekt.news/yieldblox-rekt
- SDF state-archival post-mortem (Lumen Loop): https://lumenloop.com/news/state-archival-issue-post-mortem
- CoinDesk, BlackWallet theft: https://www.coindesk.com/markets/2018/01/15/400k-hacker-makes-off-with-stellar-lumens-in-blackwallet-theft
