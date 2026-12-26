# Changelog

Every version runs on testnet only. None has been audited independently.

## 3.0.0 · 2026-12-26

**The right key, the wrong meaning.**

- **The shield** for v2 accounts: known destinations, no standing allowances, a breaker inside the account, and a second program whose signature the account demands for dangerous requests
- **`execute`**: the owner signs what may leave and what must arrive, and the account compares its real balances
- **`qs-verify`**: a separate Rust program with two decoders that reads a request before you sign
- **Mandates** for agents, and **tripwires** that look the same on chain
- After a guardian recovery, the money can go to the haven, and nothing can be loosened for 30 days
- Payments signed today are worthless in two minutes, everything else in 15
- **The Replay Lab**: twelve thefts on testnet, each with and without the shield
- App: Lab and Shield pages
- Watchtower: opens tripwires, asks several RPC operators and compares them, keeps canaries alive
- Fixed: the command line signed a break-glass rescue again on each retry, although the sheet is a one-time key. It now signs once and sends the same call again
- Fixed: the sponsor paid for transactions that failed on chain without charging anyone, and parallel requests shared one budget

## 2.1.0 · 2026-12-26

**For people who sleep, and for accounts that can't be upgraded.**

- **Two-key mode** for v2 accounts: an unknown address gets money only if two different kinds of key agree. A stolen or forged Ed25519 key alone takes nothing, watched or not
- **Lifeboat**, a new contract for ordinary `G…` accounts: after a canary trip or a distress call, anyone can carry the money to the owner's post-quantum account, and nowhere else
- **A backup watchtower** on GitHub's schedule. It needs no secret and finds accounts by itself
- App: a Lifeboat page, and a choice of two keys on the Rescue page
- Fixed, found in our own review before anyone used it: one ML-DSA key could count as two in two-key mode, and an Ed25519 session still paid at once
- Tests: random fights about payments that know which keys really signed
- New: security policy, audit package, list of limits, proof page

## 2.0.0 · 2026-12-26

**Assume that the key is already stolen.**

- An account with an instant budget, a public queue, a haven, a ladder of keys, freezes and disputes
- Release Guard: accounts that refuse an upgrade by their own rules, and a replay of 19,696 requests against old and new code
- Incident registry, Sentinel, dormancy plans
- App: Rescue and Releases pages

## 1.0.0 · 2026-12-25

**Commit today, switch at Q-Day.**

- Accounts that hold the hash of an ML-DSA key, and switch from Ed25519 in steps
- Quantum Canaries for Ed25519 and P-256
- Guardians with veto, and a break-glass key made of SHA-256 only
- ML-DSA verifier and canary policy for OpenZeppelin accounts
- SDK, command line, sponsor, watchtower, radar, web app
- A count of every classic account on Mainnet
