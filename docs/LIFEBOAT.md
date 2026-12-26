# Lifeboat: a way out for ordinary accounts

An ordinary Stellar account (`G…`) has an Ed25519 key as its master, and today no other kind of signer. CAP-72 would let a contract guard such an account, but it is a draft without a protocol version. So we built what is possible now: a contract that can't make the account safe, but can get the money out.

## How it works

1. **Board.** The owner signs one transaction. It names a **haven**, which is a contract account with a post-quantum key, and gives the Lifeboat contract a token allowance. The money stays where it is and the owner uses it as before.
2. **Wait.** While nothing is wrong, the contract refuses everybody (`Calm`).
3. **Leave.** Once one of the owner's canaries has tripped, *anyone* may call `evacuate`. The owner doesn't sign and may be asleep. The money goes to the haven. The caller can't choose another address.

The owner can also name a **crew**: people who may call distress together, for an attack that no canary noticed or a lost key.

A reward of up to 1% goes to whoever carries the money over, if the owner offers one. It is paid only after a canary has tripped. A crew that calls distress earns nothing, so it has no reason to do that without need.

The contract has no admin, no upgrade and no pause.

| Function | Who may call it |
|---|---|
| `board`, `leave` | the owner |
| `distress` | enough of the crew |
| `evacuate` | anyone, after a trip or a distress call |
| `keep_alive` | anyone. It keeps the entry on the ledger |
| `boat`, `alarm` | anyone, to read |

## What it can't do

- **It is a race.** The Ed25519 key remains the master of a `G…` account. Whoever forges its signature can empty the account before the boat leaves. A canary helps only if it trips before that.
- **Allowances end.** After about 170 days the owner has to board again. The Watchtower and the app say when.
- **The reserve stays.** A few XLM can't leave a classic account while it exists.
- **Somebody has to call it.** The Watchtower does, its [backup on GitHub](../.github/workflows/watchtower.yml) does, and the reward is for strangers.

Money that shouldn't depend on a race belongs in a QuantaSwitch account today. The Lifeboat is for people who haven't moved yet.

## Check it

- Tests: `contracts/tests/tests/suite/lifeboat.rs`, `packages/sdk/test/lifeboat.test.ts`, `packages/watchtower/test/boats.test.ts`
- On testnet: rows 61 to 65b in [PROOF.md](./PROOF.md#version-2)
- `npm run drill:backup`: an account boards, its owner does nothing, a simulation canary trips, and a watchtower that was started afterwards and was never told about the account saves it
- In the app: **Lifeboat → Put someone to sleep**
