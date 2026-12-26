# What it can't do

This list is complete as far as we know. If you find something that belongs here, [tell us](../SECURITY.md).

## In general

- **Testnet only, and not audited.** Our own tests and our own review are not an audit. Don't use it with real money.
- **Only the account's own authorization is post-quantum.** On Stellar today, fee payers and consensus still use Ed25519. With the sponsor *you* hold no Ed25519 key, but the envelope around your transaction is still signed with one.
- **ML-DSA (FIPS 204) is young.** That is why the break-glass sheet uses hashes only.
- **Not finished:** no Mainnet deployment, and the packages aren't on npm.

## The canary

- **It notices only an attacker who claims the bounty.** A silent one never trips it.
- What still protects against a silent attacker: two-key mode, Hybrid and PostQuantum accounts, the sunset date and the panic button.
- An Armed account of version 1 can lose up to its daily Ed25519 allowance until something locks it. `quantum_at_risk()` returns that number. The same holds for version 2 without two-key mode, up to its instant budget.

## Accounts of version 2

- **The instant budget is gone at once**, for a thief whose key may use it. In two-key mode the Ed25519 key may not. The ML-DSA key still may.
- **Without two-key mode, silence costs money.** Everything above the budget is safe only if somebody notices before the delay ends.
- **With two-key mode, silence costs nothing for 14 days** if one key was stolen. A thief who has the ML-DSA key, and in an Armed or Hybrid account the Ed25519 key too, can ask to switch the mode off. That takes 14 days, in which the guardians or the sheet can call it off.
- **If the canary trips, an account in two-key mode without guardians has one key left.** It can still pay from its budget, to its haven and to addresses it already trusts. For anybody else its owner has to wait 14 days for a change.
- **A thief who holds the owner's keys, enough guardians and the sheet can't be stopped.**
- **It is a new account and not an update.** Version 1 has no upgrade function, so its owner moves the money.
- **The haven receives tokens.** A deposit in another protocol has to be withdrawn first. A token that refuses the transfer stays behind.

- **In version 1, delays count ledgers only.** If ledgers close faster than every five seconds, they end sooner. And its signatures have no limit on how long they live: an RPC operator that lies about the ledger number can get one that lives longer than it should. Version 2 needs both clocks, and since release 3.0.0 the account refuses long lifetimes.

## The shield

- **It is off until the owner turns it on.** A new account has the rules of version 2.
- **A stolen Ed25519 key can still pay addresses that you have paid before,** up to the daily budget or until the breaker trips. A thief gains nothing by it unless such an address is theirs.
- **Someone with both keys** can start a first payment. It leaves after a public day unless someone calls it off.
- **The breaker lets the payment that trips it through,** and ends after a day. The Binance replay loses 40 of 1,000 for that reason.
- **`execute` weighs only tokens with a budget or a bound.** One you hold and never named can leave through a plan you signed. The verifier says so.
- **A tripwire's first use works.** What it may pay is bait. Somebody who knows its secret has to be awake, normally the watchtower.
- **The verifier helps only on another device,** and only if you read what it says. Its key file isn't encrypted.
- **Exchange numbers (`M…`)** go through the queue the first time. A mandate can't name one.
- **The Replay Lab shows mechanics,** on accounts with a fast clock, with attacks that we chose.

More in [v3/DESIGN.md](./v3/DESIGN.md#what-it-cant-do). What the plan has and we didn't build is in [v3](./v3/README.md#what-is-not-built).

## Ordinary `G…` accounts

- **They can't be made safe from the inside.** Their Ed25519 key is the master. That changes only when the protocol allows it: CAP-72 is a draft without a protocol version.
- **The Lifeboat is a race.** It helps if a canary trips, or the crew calls distress, before the attacker comes to this account. More in [LIFEBOAT.md](./LIFEBOAT.md).
- **A dormancy plan doesn't stop a thief.** It is for silence, not for theft.

## Watchtower

- **It must run.** The shield, two-key mode and the breaker work without it, inside the account. We don't operate a service. The backup on GitHub's schedule may start late, and GitHub pauses it after 60 days without a commit.
- **It follows fixed rules** and has no trained model.
- **It can act only where the owner named it as a helper**, except for what is open to everyone: locking an account after a trip, applying an account's own release rules, and carrying a Lifeboat.

## The app and the tools

- **The web app is a testnet tool.** Whoever can run code in the page while it is unlocked can use the keys. It pays fees from its own Friendbot account.
- **Passkeys** are tested with Chrome's virtual authenticators and not with physical devices.
- **The wallet connection** is tested with the real extension, version 5.55.0, in Chromium on Linux. Other browsers, the mobile app and hardware wallets are untested.
- **Guardians with a classic `G…` address** can't sign on the Recovery page. They need the SDK, and they stop counting after Q-Day.
- **The command line** keeps testnet keys unencrypted in `.quanta/`, readable only by you.
