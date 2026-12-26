# Security

**This software has not been audited by anyone independent. It runs on testnet. Don't use it with real money.**

## Report a weakness

Please report it in private: [open a security advisory](https://github.com/harsh11067/stunning-octo-guide/security/advisories/new). Don't open a public issue for it.

Helpful in a report: which contract or package, what an attacker needs to have, what they get, and the steps or a failing test. The suite in `contracts/tests` signs real authorization entries, so most attacks fit into a test of a few lines.

This is a small project without a bug bounty. You get an answer, credit if you want it, and a test that keeps the mistake from coming back.

## What counts

The most serious findings are ways around these promises:

1. In an Armed account, an Ed25519 signature alone changes the account or spends more than its allowance.
2. After lockdown or in the PostQuantum phase, any Ed25519 or P-256 signature is accepted.
3. In a v2 account, money leaves faster than the budget and the queue allow, or a hotter key overrules a colder one.
4. In two-key mode, one key alone sends money to an address the account doesn't trust.
5. A rescue, a sweep or the Lifeboat sends money anywhere but to the owner's haven.
6. A canary can be tripped without a valid signature of its key, or somebody could know that key.
7. A signature is accepted for another account, network, call or time than the one it was made for.

[LIMITS.md](./docs/LIMITS.md) lists what is known and not promised. [AUDIT.md](./docs/AUDIT.md) has the scope, the trust assumptions and the invariants.

## Supported versions

Only the newest commit on `main`. Contracts of version 1 and the Lifeboat can't be changed once deployed, so a fix there means a new contract, and owners have to move.

## Keys

The project will never ask for your secret key, recovery phrase or recovery sheet. Not in an issue, not in a chat, not in the app.
