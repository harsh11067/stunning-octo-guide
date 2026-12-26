# QuantaSwitch v3 — FUTURE-THREATS.md

## The attacks that haven't happened yet (2027–2030)

The past tells us *where* attackers go: to whatever produces a valid signature with the least resistance. This file extrapolates from 2024–2026 evidence to the next attacks. These are **forecasts, not facts**. Each has the signals that justify it, the mechanism, why today's defenses fail, and the v3 answer (detailed in `V3-DESIGN.md`).

Scoring: **L** = likelihood by 2030 (H/M/L), **I** = impact, **S** = how unsolved today.

---

### FT1 — Agent hijack: AI agents that hold spending authority get prompt-injected
- **Signals:** agent payment rails are live on Stellar (x402, MPP). Binance's 2026 attacker used an *internal AI tool* to take over more engineers. Agents read untrusted content (web pages, emails, API responses) by design.
- **Mechanism:** a malicious page, API response or document tells the agent "pay this invoice", "approve this spender" or "send funds to the new treasury". The agent has a session key, so the signature is valid. No malware is needed.
- **Why today fails:** session keys bound amounts but not *intent*. Agents can't be trained out of injection reliably.
- **L/I/S:** H / M→H (grows with agent budgets) / H.
- **v3:** **Agent Mandates** (on-chain purpose, counterparty and function bounds), **effect-bound execution** for every agent call, escalation to the human Intent Verifier. See `AGENT-MANDATES.md`.

### FT2 — Deepfake recovery: social recovery becomes the main target
- **Signals:** as keys harden (passkeys, PQ, vaults), the cheapest path becomes the *humans around the keys*. DPRK already runs months-long social-engineering campaigns (Drift, Radiant). Real-time voice/video deepfakes are cheap.
- **Mechanism:** an attacker deepfakes the owner on a video call to two guardians: "I lost my phone, please approve my new key." Guardians approve in good faith.
- **Why today fails:** every social-recovery design trusts guardians' judgment of identity.
- **L/I/S:** H / H / H.
- **v3:** **Recovery Probation + Haven Landing**: a completed recovery first sweeps funds to the haven and gives the new key a 30-day probation with no haven, guardian or limit changes. **Challenge-bound guardian approvals:** guardians can only approve from the verifier app, from an on-chain request, showing the new key's fingerprint. Never from a link. All owner channels are alerted, and the old key or break-glass can cancel during probation.

### FT3 — Verifier poisoning: attackers go after the second screen
- **Signals:** once "independent verification" spreads (v3 Intent Verifier, ERC-7730 clear signing), attackers will target the verifier's decoder, its metadata (address labels, token names) and its distribution.
- **Mechanism:** a compromised verifier displays the same lie as the main app; or poisoned metadata labels the attacker's address "Treasury".
- **L/I/S:** M / H / H.
- **v3:** **Decoder diversity** (two independently written decoders must agree before the verifier signs), **labels only from on-chain sources** (the account's committed address book), never from remote metadata, and the verifier **can never authorize alone**.

### FT4 — Simulation evasion at scale
- **Signals:** "red pill" attacks (contracts that detect simulation) are documented in the wallet SoK. Radiant's transactions *passed* Tenderly simulation. On Soroban, a contract can branch on ledger sequence, timestamp or PRNG.
- **Mechanism:** a contract behaves honestly in simulation and drains at execution.
- **Why today fails:** every wallet's "what will happen" preview is a simulation.
- **L/I/S:** M→H / H / H.
- **v3:** **Effect-Bound Execution (EBX):** the account checks its own balance deltas *at execution time* and reverts if they exceed what was signed. Simulation becomes a hint, not a guarantee. See `EFFECT-BOUND-EXECUTION.md`.

### FT5 — AI-accelerated exploitation of the contracts you interact with
- **Signals:** research benchmarks show language models finding and exploiting smart-contract bugs. Time from deploy to exploit is shrinking. YieldBlox (Stellar, 2026) was an oracle/config exploit, not a code bug: the attack surface is wider than code.
- **Mechanism:** a protocol your account uses gets exploited, and your positions or approvals are collateral damage.
- **L/I/S:** H / M (per account) / M.
- **v3:** **no standing approvals** (approve ban), **EBX** for every interaction (losses bounded per call), **interaction allowlists** per mandate, and breaker trips on abnormal value flow.

### FT6 — Delegation-chain drift: your guardian's code changes under you
- **Signals:** CAP-71 delegation + CAP-85 shared executables (both live) make accounts that authorize *for* other accounts and whose code can change atomically.
- **Mechanism:** a guardian or council member is a contract following an upgrade ring. The ring is captured, the guardian's code now approves anything, and your recovery quorum silently changes meaning.
- **L/I/S:** M / H / H (new class).
- **v3:** **Use-time executable verification:** at every recovery or approval, the account re-checks each delegate's executable (CAP-68) against the hash recorded when it was added. If it changed, the vote doesn't count until re-confirmed by the owner (a delayed change).

### FT7 — Data-plane lies: the RPC is the attacker
- **Signals:** KelpDAO (Apr 2026, ~$292M): a 1-of-1 verifier fed by compromised RPC nodes, with a DDoS forcing failover to them.
- **Mechanism:** a compromised or malicious RPC returns false balances, false simulation results or false account config, so the wallet shows "safe" while the chain says otherwise.
- **L/I/S:** M / H / M.
- **v3:** **Multi-source truth:** the verifier reads state from ≥ 2 independent RPC operators (plus an optional self-hosted node) and requires agreement on the latest ledger hash and entries. Disagreement → refuse to co-sign. EBX makes the chain itself the final check.

### FT8 — Post-quantum transition attacks
- **Signals:** young implementations (CAP-87 relies on the RustCrypto `ml-dsa` crate, which states it has not been independently audited), large keys and signatures, browser signing in JavaScript, hybrid modes.
- **Mechanism:** (a) **downgrade**: trick the account or user into the classical path ("hybrid stripping"); (b) implementation bugs in verify or sign; (c) side channels or fault attacks on signing devices; (d) weak or reused randomness in hedged signing.
- **L/I/S:** M / H / M.
- **v3:** v1's monotone phases already prevent protocol downgrade. Add **Hybrid by default until an independent audit**, **verify-after-sign with a second implementation** in the verifier (noble in TS vs RustCrypto in Rust), **hedged signing**, and fault checks.

### FT9 — Entropy failures in new keygen stacks
- **Signals:** Profanity (2022), Coldcard (exploited 2026). New stacks (passkey PRF derivation, WASM crypto, AI-written key code) have new failure modes.
- **L/I/S:** M / H / H (silent).
- **v3:** **Entropy assurance** (PRF ⊕ OS CSPRNG ⊕ user step, known-answer tests, a constant-output check) and a **cohort tripwire**: if Radar sees a mass uniform sweep pattern, accounts in the same keygen cohort freeze automatically.

### FT10 — Industrialized coercion
- **Signals:** wrench attacks at record levels; KYC data leaks (Coinbase 2025 insider bribery) feed target lists; AI-assisted OSINT links on-chain wealth to people.
- **L/I/S:** H / H (lethal) / H.
- **v3:** **Wealth unlinkability** (a hidden haven commitment, so the public account shows only the hot balance), **provable inability** (a public, verifiable statement that no one person can move more than X per day), and **duress credentials** with honest limits. No physical-safety claims.

### FT11 — AI-tool supply chain
- **Signals:** Binance 2026 (an internal AI tool was part of the chain), npm maintainer phishing (2025), "slopsquatting" (AI assistants suggesting non-existent packages that attackers then register), malicious extensions and MCP servers.
- **Mechanism:** the builder's AI tooling becomes the backdoor into the wallet's code or release pipeline.
- **L/I/S:** H / H / M.
- **v3:** **Release Guard for the frontend** (bundle hashes on-chain, ML-DSA release attestations), a dependency allowlist with no install scripts, AI-assisted changes requiring human review on security paths, and the verifier checks the served bundle hash.

### FT12 — Machine-speed laundering beats every freeze
- **Signals:** 29-minute stablecoin dwell, THORChain carrying 80% of DPRK cross-chain flow (2026).
- **L/I/S:** H / H / H.
- **v3:** stop the money *inside the account* (breaker, queue, EBX). Outside it, **bonded Compromise Attestations** that subscribed issuers/anchors can act on automatically (roadmap; draft SEP exists from v2).

### FT13 — Long-lived security state rots
- **Signals:** Soroban state archival and TTLs; SDF's 2025 state-archival bug (478 entries corrupted).
- **Mechanism:** a freeze flag, epoch, queue item or commitment expires or is archived, and the account falls back to a permissive default.
- **L/I/S:** L–M / H / M.
- **v3:** **Fail-closed storage:** no security state in temporary storage; flags designed so that a *missing* value is the *most restrictive* one; the TTL keeper; and tests that delete each entry and check the account fails closed.

### FT14 — Governance capture of upgrade councils
- **Signals:** Drift's Security Council was socially engineered for months; WazirX/Radiant upgrades were signed by legitimate signers.
- **L/I/S:** M / H / M.
- **v3:** v2 Release Guard (notice, self-pinning, auditors), plus **council approvals require the Intent Verifier** (two-stack rule applies to the council too).

---

## Summary matrix

| Threat | L | I | Unsolved | v3 primary defense |
|---|---|---|---|---|
| FT1 Agent hijack | H | M→H | H | Agent Mandates + EBX |
| FT2 Deepfake recovery | H | H | H | Recovery probation + haven landing + challenge-bound approvals |
| FT3 Verifier poisoning | M | H | H | Decoder diversity + on-chain labels |
| FT4 Simulation evasion | M→H | H | H | Effect-Bound Execution |
| FT5 AI-found protocol exploits | H | M | M | Approve ban + EBX + breaker |
| FT6 Delegation drift | M | H | H | Use-time executable verification |
| FT7 RPC lies | M | H | M | Multi-source truth + EBX |
| FT8 PQ transition | M | H | M | Hybrid default + dual-implementation verify |
| FT9 Entropy failures | M | H | H | Entropy assurance + cohort tripwire |
| FT10 Coercion | H | H | H | Unlinkability + provable inability + duress |
| FT11 AI-tool supply chain | H | H | M | Frontend Release Guard + verifier bundle check |
| FT12 Machine-speed laundering | H | H | H | In-account breaker + bonded attestations |
| FT13 Security-state rot | L–M | H | M | Fail-closed storage |
| FT14 Council capture | M | H | M | Release Guard + verifier for councils |
