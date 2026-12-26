# QuantaSwitch v2 — VISION.md

## Assume breach.

> Every wallet tries to stop the theft. QuantaSwitch v2 assumes the keys are **already stolen**, by malware, by a phishing signature, by a SIM swap, by a quantum computer, by a bad upgrade, and still gets the money back.

v1 answered *one* attacker: the quantum computer. v1 is done, tested and on testnet: 34 transactions, 11 failed attacks, 105 contract tests, fuzzing and mutation testing.

v2 answers **every attacker who ends up holding a key**, including the people who ship the code.

---

## 1. The uncomfortable truth about "recovering" an account

Today "account recovery" in crypto means: *you lost your key, guardians give you a new one.* That solves loss. It does not solve **theft**, because the thief holds a valid key and moves the money in the same ledger. By the time anyone "recovers" the account, it is empty. A recovered empty account is a consolation prize.

Real recovery has three requirements no Stellar account meets today:

1. **Money can't leave faster than the owner can react.** Large outflows must wait in public.
2. **When two parties hold valid keys, the protocol, not the fastest submitter, decides who wins.** Cold keys must beat hot keys deterministically.
3. **There must be a safe place to fail to.** When an account is contested, funds should flow to a destination the owner committed to long before the breach, and *anyone* can trigger that safely.

v2 builds exactly that, natively in Soroban, and uses Stellar capabilities that most builders don't know exist.

---

## 2. The five pillars of v2

### Pillar 1 — The Rescue Vault (*money can't leave faster than you can react*)
- Small amounts move instantly within per-token budgets (v1 allowances).
- Anything larger enters a **public outflow queue** with a delay. It is visible on-chain, watched by the watchtower and announced to your phone.
- During the delay, any key **colder** than the one that queued it can cancel it.
- **Fail-to-haven:** `sweep_to_haven` moves everything to a **haven** address you committed weeks earlier (typically a cold QuantaSwitch account with no hot keys at all). Because the haven was fixed long before the breach, a sweep is safe *whoever* triggers it: you, your guardians, the Sentinel bot, or, once an account is frozen or locked down, anyone.

This is the Bitcoin "vault covenant" idea (BIP-345 / OP_VAULT), which Bitcoin still can't do natively. On Soroban it's ordinary contract logic.

### Pillar 2 — The Authority Ladder (*cold beats hot, deterministically*)
```
  Session key  <  Ed25519 daily  <  ML-DSA owner  <  Guardian quorum  <  Break-glass (hash-based, offline)
      hot                                                                         cold
```
Every pending action records the tier that created it. A higher tier can always cancel a lower tier's pending action. The hotter the key, the longer its security-reducing changes wait. A race between thief and owner stops being a race: whoever holds the colder key wins, with no fee war and no front-running.

### Pillar 3 — Revocation, not just replay protection
Soroban's nonces stop a signature being used **twice**. They do nothing about signatures that were **collected but not yet used** (phished, intercepted, pre-signed). v2 adds:
- **Signature epochs:** one call (`bump_epoch`) invalidates every outstanding signature at once.
- **Contract-enforced expiry:** each signature carries `expires_at`, capped per action class (e.g. 2 minutes for spends), enforced by the account itself, not just by the wallet's goodwill.
- **Dual-clock delays:** Protocol 30 lets ledgers close within the same second (CAP-88), so counting ledgers is no longer a safe clock. Every v2 delay is checked in seconds **and** ledgers.

### Pillar 4 — Release Guard (*the people who ship the code are attackers too*)
A security account is only as secure as its upgrade path. If one Ed25519 key can upgrade every account, a quantum computer (or a stolen laptop) owns the whole fleet. v1 avoided that by having **no upgrades at all**. v2 keeps "pinned" as the default and adds a second, opt-in mode built on **CAP-85 (externally managed executables, Protocol 28)**:

- A non-upgradeable **release registry** owns the shared code reference.
- A release activates only after a **public notice period (the exit window)**, approvals from a **post-quantum council** (whose members are themselves QuantaSwitch accounts), and published evidence: a reproducible build (SEP-58), a CI attestation (SEP-55), an interface diff (SEP-48), a storage-compatibility check and a **Differential Authorization Replay**. That replay re-runs every real past authorization against the new code and shows every decision that changed.
- **Self-defending accounts:** each account stores its own release policy ("I accept only releases approved by these auditors with at least 14 days' notice"). If a pending release violates it, *anyone* can call `pin_if_policy_violated()`. The **old, trusted code** checks the policy and pins the account to the current version before the new code can take over.
- **Release rings and rollback:** canary ring first, stable ring after a soak. One-transaction rollback to a known-good, rollback-safe version.

### Pillar 5 — Rescue for the 11 million accounts that aren't smart accounts
QuantaSwitch's own Mainnet count: **11,351,113 classic accounts** and **49.1 billion XLM** movable by Ed25519 alone (ledger 66,159,231). v2 gives them a path today and a better one tomorrow:
- **Dormancy Plans (live now, classic Stellar):** CAP-21 transaction preconditions (`minSeqAge`) make a pre-signed evacuation that becomes valid only after N months of inactivity. Any activity by the owner silently voids it. It's an opt-in answer to SDF's open "dormant accounts" question, with no contract and no new protocol.
- **Compromise detection for G-accounts:** since CAP-67 (Protocol 23), classic payments emit unified asset events, so the watchtower can stream a legacy account's outflows and alert in seconds.
- **Shield mode (ready for CAP-72):** when contract signers for G-accounts land, a QuantaSwitch contract becomes the G-account's signer. The Rescue Vault, the ladder and ML-DSA then arrive **without moving funds or changing the address**.

---

## 3. And beyond the account: ecosystem pieces

| Piece | What it does |
|---|---|
| **Sentinel** | A guardian with *least privilege*: it can only freeze (auto-expiring), sweep to haven and pin. It can never move funds anywhere else. It runs anomaly detection on account behaviour. A false positive costs a delay, never money |
| **Hidden guardians** | Guardians stored as hash commitments (`sha256(address ‖ salt)`) and revealed only at recovery. Attackers can't target people they can't find. Hash-based, so post-quantum |
| **Verified guardians** | Uses CAP-68 (`get_address_executable`) to check that a "post-quantum guardian" really runs QuantaSwitch code, not an admin-controlled impostor |
| **Delegated authority** | CAP-71 (Protocol 27) delegation: guardian quorums and organisation vaults approve in **one** authorization entry, nested to any depth |
| **Post-quantum sign-in to anchors** | SEP-45 (web authentication for contract accounts): sign in to anchors for KYC (SEP-12) and deposits (SEP-24) with an ML-DSA account |
| **Compromise Attestation** (draft SEP) | When the ladder confirms a breach, the account publishes a signed, structured incident record: since when, which transactions are disputed. Issuers with clawback, anchors and exchanges can act on evidence instead of support tickets |
| **Security Stages** | Like L2BEAT's rollup stages: every account gets a public Stage 0/1/2 rating computed on-chain from its configuration |

---

## 4. Security Stages (what users see)

| Stage | Requirements (all computed on-chain by `security_stage()`) |
|---|---|
| **Stage 0 — Exposed** | Classical phase, or no PQ key committed |
| **Stage 1 — Protected** | Armed or later · break-glass sheet committed · ≥ 2 guardians · canary subscribed · sunset set · outflow queue enabled |
| **Stage 2 — Sovereign** | PostQuantum · haven committed (with a delay of at least 7 days to change it) · hidden or verified PQ guardians · Ed25519 guardians removed · pinned, **or** following releases with an exit window of at least 14 days and a policy requiring independent approvals |

The stage shows as a badge in the app and on the Network page (fleet distribution), so users have one number to improve.

---

## 5. Why this is groundbreaking, not just bigger

Claims below are "as far as we found". Check them again before the pitch.

1. **A vault covenant with fail-to-haven, as plain account logic on Stellar.** Ethereum has delay modules for multisigs (e.g. Zodiac's Delay modifier), and Bitcoin's OP_VAULT is still a proposal. None of them combine a queue, a colder-key cancel, a sweep that anyone can trigger to a pre-committed haven, and post-quantum keys.
2. **A deterministic cold-beats-hot authority model** in a smart account. Key-compromise races become protocol decisions.
3. **Post-quantum upgrade governance:** a release council whose signatures are ML-DSA, plus accounts that enforce their own release policy using their *current* code.
4. **Differential Authorization Replay:** a new review artifact for account upgrades. "This release changes exactly these 3 decisions out of 4,812 real past authorizations."
5. **Rescue for classic accounts without a hard fork:** CAP-21 dormancy plans today, CAP-72 shield tomorrow.

---

## 6. What we will not claim
- Funds that already left the account can't be pulled back by QuantaSwitch. The point of v2 is that large amounts **can't leave before the delay ends**. Clawback is an issuer's power, used only on evidence and outside our control.
- The instant budget (allowance) is always at risk to a stolen hot key. That's the price of instant payments, and the UI shows the number.
- Release Guard reduces trust in upgrades. It does not remove it for accounts that choose to follow releases. Pinned accounts trust no one.
- CAP-72, CAP-89 and CAP-90 are **drafts**. Features that depend on them are designed now and labelled "ready when the protocol lands".
- Not audited. Testnet only.

---

## 7. One-paragraph pitch

"QuantaSwitch v1 made Stellar accounts survive quantum computers. v2 makes them survive *everything that ends with a stolen key*. Large payments wait in public, and any colder key can cancel them. If an account is contested, its money fails safe to a haven the owner chose weeks earlier, and anyone can trigger that. Outstanding signatures can be revoked in one call. Even the code can't be swapped under you: upgrades need a post-quantum council, a public exit window and a replay of every past decision, and your account refuses any release that breaks your own rules. And for Stellar's 11 million classic accounts there's a dormancy plan that works today and a shield that works the day CAP-72 lands."
