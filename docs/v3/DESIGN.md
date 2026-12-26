# The shield

> No signature, not even the owner's, can do more than the account's rules allow.

A wallet shows what a request will do and then asks for a signature. Thieves live in the gap between the two. The shield closes it from the other side: the account checks what the request *means*, and what it *did*.

## The rules

An owner turns on any of these with one change, `Change::Shield`. Making it stricter works at once. Making it weaker waits 14 days, and a colder key can call it off. Adding a verifier or a guardian's code always waits, because a wrong one could lock the owner out.

| Rule | What it does |
|---|---|
| `known_only` | The first payment to an address waits in the queue in public, however small. The Ed25519 key can't start one that leaves on its own word. Allowances and direct calls to other contracts are refused |
| `trip_percent`, `trip_count` | When that share of the daily budget has left, or that many payments, the account freezes itself for a day |
| `witness` | Requests with a danger flag also need the signature of a separate program |
| `landing` | After a guardian recovery the money goes to the haven, and for 30 days nothing can be loosened |
| `guardian_code` | A guardian that is a contract counts only while its code is on this list |

### Known addresses

An address is known if the owner has trusted it, if it is the haven, or if it was paid before on the word of a key colder than Ed25519. That last part matters: otherwise a thief could make an address known by paying it one stroop. An exchange customer is an address *and* a number, and paying one number says nothing about another.

### Signing outcomes

```text
execute(calls, grants, bounds)
  calls   up to 8 calls to other contracts
  grants  what those contracts may take from this account while it runs
  bounds  per token: how much its balance may change, at worst
```

The account notes its balances, runs the calls, and compares. If a bound doesn't hold, everything is undone. A token that has a budget and no bound may not shrink at all. The owner signs `at most 40 XLM leave, at least 39 USDC arrive`, and it doesn't matter what a simulation predicted. For a larger plan, `queue_execute` lets it wait in public.

Three rules of Soroban make this sound: a contract can move an account's tokens only with an authorization for exactly that transfer, nobody can call back into a contract that is running, and a failed call undoes everything.

### Danger flags

The account computes them for each request. The verifier computes them on its own, from its own reading. The account accepts its signature only if every flag the account found is in it.

| Flag | Meaning |
|---|---|
| 1 | A destination this account has never paid |
| 2 | Through the queue: more than the budget, or a first payment |
| 4 | An allowance |
| 8 | Calls to other contracts |
| 16 | Who controls the account, or how |
| 32 | The program that the account runs |

The verifier signs `sha256("QS3W" ‖ digest ‖ be32(flags))` with ML-DSA-65 under its own context, `quantaswitch-witness-v3`. That signature is worthless as an owner's signature.

### Mandates and tripwires

A mandate is a key for an agent, with a purpose: whom it may pay, which functions it may call, how much at once and per day, until when. A tripwire is a mandate that nobody is meant to use. You leave its key where keys get stolen: on a build server, in a password manager, on an engineer's laptop. Its first use works, because a refusal would warn the thief. Then every mandate rests, and in that time whoever knows the secret behind its tag, normally the watchtower, calls `trip_wire`. The account freezes, and the event names the place that leaked.

### Lifetimes

| What | At most |
|---|---|
| A payment, `execute`, `queue_execute` | 2 minutes |
| Every other request | 15 minutes |
| The break-glass sheet | 7 days, so that it works on a bad day |

A signature collected today is worth nothing next week. This holds for every account of release 3.0.0, shield or not.

## What must always hold

The names are those of the plan, [TESTS-V3](./pack/TESTS-V3.md). The wording is what the code does.

| | With the shield on | Tested by |
|---|---|---|
| K1 | No signature gives anyone an allowance directly. Through the queue it lasts at most a week | `shield.rs` |
| K2 | Other contracts are called only through `execute` or a mandate that names the call | `shield.rs`, `rescue_scope.rs` |
| K3 | What leaves at once in a day is never more than the budget, however it leaves | `rescue_invariants.rs`, `plans_keep_their_word` |
| K4 | After the breaker trips, only the haven gets money until the freeze ends or a colder key lifts it. The payment that trips it still goes through | `breaker` |
| K5 | A thief with the Ed25519 key brings nothing to an address that a colder key hasn't paid, whatever they do and however long nobody looks | `quiet_thief` |
| K6 | With a verifier, no request with a flag passes without its signature over at least those flags | `shield.rs`, `vectors/witness.json` |
| K7 | The verifier's signature alone does nothing | `shield.rs` |
| K8 | After `execute`, either nothing happened, or every bound holds and no budgeted token without a bound has shrunk | `plans_keep_their_word` |
| K9 | A stolen mandate pays only whom it may, and at most its limits | `stolen_mandate` |
| K10 | A signature older than its class allows, or from an old epoch, is refused | `rescue.rs`, `shield.rs` |
| K11 | A missing entry is never more permissive than a present one: an address nobody stored is unknown, a counter that ran out starts with a freeze check | `shield.rs` |

`quiet_thief`, `plans_keep_their_word`, `stolen_mandate` and `breaker` are random attacks in `contracts/tests/tests/suite/shield_invariants.rs`.

K9 differs from the plan. There, the first use of a honey key froze the account in the same call. That needs a public mark on the key, and then it is no trap ([why](./README.md#two-mistakes-in-the-plan)).

## What it can't do

- **Both keys stolen.** Whoever has the ML-DSA key too can start a first payment. It leaves after a public day unless someone calls it off.
- **`execute` watches the tokens it was told about**: those with a budget or a bound. A token you hold and never named can leave through a plan you signed. The verifier says so.
- **The breaker lets the payment that trips it through,** and it lets go after a day. It turns twenty minutes of theft into one payment per day, and doesn't end it.
- **A tripwire has to work once.** What it may pay is bait and can be lost. If nobody runs a watchtower that knows the secret, it is only a small mandate.
- **A verifier on the same device** shares its fate. It helps on another one.
- **It doesn't help against yourself.** An owner who is fooled, controls the verifier and ignores what it says signs the theft.
- **Money in other protocols** isn't a balance. The account can't bound it.
- **An exchange number (`M…`)** is paid through the queue the first time, and a mandate can't name one.
