# Fifteen points to audit

The research behind version 3 ends with fifteen places where contracts like ours have failed before, QS-01 to QS-15. We went through all of them in our own code on 2026-12-26. This is our own review with the help of an AI model, not an audit.

**Four led to a change.**

| | Question | Answer |
|---|---|---|
| QS-01 | Can one signature carry a second, hidden request? | No. Every context is judged. Whatever isn't recognized counts as control of the account |
| QS-02 | Can the spending limit be passed by other means than `transfer`? | No. `approve` is no payment and is refused for Ed25519, negative amounts are refused, sums are checked one after the other |
| QS-03 | Can one guardian vote twice, or none be enough? | No. Duplicates are refused in the list and in the vote, a threshold of zero too |
| QS-04 | Can old sessions survive a recovery, or thieves restart one forever? | Sessions end with it. An owner who is pestered replaces the guardians, which cancels at once |
| QS-05 | Can someone take an account's address before it exists? | No. The address contains the hash of the whole setup |
| **QS-06** | Can a one-time key sign twice? | **The command line did.** Each retry of `recover breakglass` signed anew. Two different signatures with such a key can let others forge a third. Now it signs once, keeps that call, and sends the same one again. It also checks *before* signing that the sheet belongs to the account. The web app already did |
| QS-07 | Overflows, or a period of zero? | Overflow stops the contract, zero is refused |
| QS-08 | Do deadlines hold when ledgers close faster? | Version 1 counts ledgers only, so its delays can become shorter. Version 2 needs both time and ledgers to pass. In [LIMITS](../LIMITS.md) |
| **QS-09** | What if stored data is archived? | The contracts then refuse. But **the watchtower kept only accounts alive and not the canaries** they listen to. Now it does both, and raises an alarm if one is missing |
| QS-10 | Can a signature be used in another place, or bent? | No. Exact lengths, a context of its own for each purpose, the network and the account in the digest |
| **QS-11** | Can the sponsor be drained? | Partly, before. **A transaction that failed on chain cost the sponsor and was charged to nobody,** and many requests at once shared one budget. Now the most it can cost is held back before sending, and settled afterwards |
| **QS-12** | What if the RPC operator lies? | The watchtower asked another one only when the first fell behind. **Now it compares them entry by entry** and raises an alarm when both can't be right |
| QS-13 | Can a lying operator get a signature that lives too long? | Not in version 2, where the account refuses it. In version 1 it can. In [LIMITS](../LIMITS.md) |
| QS-14 | Does the passkey vault fall back to something weaker? | No. If the passkey can't do it, the app says so and offers the password |
| QS-15 | Can a package run code while it is installed? | Versions are locked, the page has a strict content policy, and CI installs without install scripts |

Tests: `packages/cli/test`, `packages/sponsor/test`, `packages/watchtower/test`. The first was also tried on testnet: the connection was cut twice after signing, the stored call stayed the same byte for byte, and [landed](https://stellar.expert/explorer/testnet/tx/77f1942acc2c35416f7c9459693c2bba71baba362327a398e2c2fb488ab200f2) on the third try.
