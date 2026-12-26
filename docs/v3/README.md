# Version 3: the right key, the wrong meaning

Versions 1 and 2 ask who signed. Most of the money stolen in recent years left with a **valid** signature: the screen lied, the server lied, or an agent was talked into it. In version 3 the account itself decides what a signature may mean.

| Read | For |
|---|---|
| [DESIGN](./DESIGN.md) | How it works, what must always hold, and what it can't do |
| [REPLAY-LAB](./REPLAY-LAB.md) | Twelve thefts, repeated on testnet with and without the shield |
| [VERIFIER](./VERIFIER.md) | `qs-verify`, the second program that reads a request before you sign |
| [FINDINGS](./FINDINGS.md) | Fifteen points to audit, what we found in our own code, and what we changed |
| [pack/](./pack/README.md) | The design documents from before the code |

Where a document in `pack/` and these pages disagree, these pages and the code are right.

## What is built, and runs on testnet

The shield is a setting of `quanta-account-v2` from release 3.0.0 on. Every account can switch it on, and every rule is optional.

| Defense in the plan | What was built | Where |
|---|---|---|
| A1 Effect-bound authorization | A first payment to an address waits in public. No standing allowance. No direct call to another contract | `shield.rs` |
| A2 Effect-bound execution | `execute(calls, grants, bounds)`: the owner signs what may leave and what must arrive, and the account compares its real balances | `execute.rs` |
| A3 Two-stack verifier | A separate program with two decoders. The account refuses dangerous requests without its signature | `tools/qs-verify`, `Shield::witness` |
| A4 Self-tripping breaker | The account freezes itself after too much or too many payments in a day | `shield::watch` |
| A5 Honey keys | Tripwires that look like any other mandate, on chain too | `mandate.rs`, `trip_wire` |
| A6 Destination integrity | Known and unknown addresses, also for exchange numbers (`M…`). The verifier warns of lookalikes | `muxed.rs`, `qs-verify` |
| A7 Short lifetimes | 2 minutes for a payment, 15 for everything else, 7 days for the sheet | `auth.rs` |
| A8 Agent mandates | A key with named payees, named calls, and limits per payment and per day | `mandate.rs` |
| A9 Recovery probation, haven landing | After a guardian recovery the money goes to the haven, and nothing can be loosened for 30 days | `Shield::landing` |
| A10 Executable check at use | A guardian contract counts only while it runs the code that was approved | `Shield::guardian_code` |
| A12, parts | Several RPC operators that are compared with each other, entry by entry | `packages/watchtower` |

Also new: the Replay Lab (`npm run lab`), and the pages **Lab** and **Shield** in the app.

## What is not built

| Part | Why |
|---|---|
| A11 Coercion resistance: a hidden haven, a duress key | Not started. The delays already limit what a forced owner can give away, but the haven is public |
| A12: bundle hashes on chain for the web app, checks of key generation, a cohort alarm | Not started. The verifier limits what a changed web app can do |
| Mandates that name an exchange number (`M…`) as payee | Not started. Name the plain address or pay through the queue |
| Approvals bound to a challenge for guardians | The Recovery page shows the exact request instead. Nothing on chain enforces it |
| A comparison of balances outside the listed tokens | Can't be done in a contract: it doesn't know which tokens it holds. See [DESIGN](./DESIGN.md#what-it-cant-do) |
| `FRONTEND-V3.md` | The plan names this file, but we never had it. The pages follow the rest of the app |
| The standards and papers of the research agenda | Not started |

## Two mistakes in the plan

**Honey keys in public storage are no trap.** The plan stored a flag next to each planted key. Everything a contract stores is public, and anyone can also simulate a payment for free, so a thief could have told a trap from a real key. Now each mandate stores one tag that looks random. For a trap, the owner knows a secret that opens it. The first use of *any* mandate is followed by a short rest, and in that time the watchtower opens the tag. The chain shows a difference only when it is too late.

**A breaker can't measure a share of the balance.** The plan let the account freeze itself when a share of its balance had left. That needs a balance from the beginning of the day, which nobody can force to be true: a thief could have paid money in first. The breaker counts against the daily budget instead, which only a colder key can raise.
