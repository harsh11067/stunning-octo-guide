# Design decisions

Where the implementation differs from the first design, and why. Most of these close a hole that was found while building or testing.

## Security

**1. The account address commits to its whole configuration.**
First design: `address = f(factory, salt)`. Anyone who saw a deployment in flight, or knew the salt, could deploy *first* at the same address with their own guardians, and users fund addresses before they exist. Now the salt is `sha256(salt ‖ xdr(init))`: change anything and the address changes.

**2. Panic and veto need full admin rights.**
First design: a PQ signature alone could call `panic_lockdown` and `recovery_veto`. Lockdown drops the Ed25519 requirement, so a thief holding only the PQ key could panic, become sole admin, and veto the guardians' rescue. Before lockdown both now need Ed25519 **and** ML-DSA.

**3. Lockdown is computed live, not only latched.**
First design: `__check_auth` latches the lockdown when it sees a tripped canary. It can't: rejecting the call rolls the write back. So each Ed25519 signature is checked against the live canaries and the sunset, and `sync_canaries` (open to anyone) makes the result permanent. Nothing depends on the watchtower being awake.

**4. A canary that can't be read counts as tripped, for Ed25519 only.**
Failing open would let an attacker win by breaking the lookup. ML-DSA signatures never read a canary, so a faulty one can't lock an owner out.

**5. Ed25519 guardians are refused after Q-Day.**
A `G...` guardian can be forged by the very attacker that lockdown is about. Once the reason is a tripped canary or the sunset, they no longer count, neither to start a recovery nor when it executes.

**6. Every new PQ key needs a proof of possession,** not only the first: arming, rotation, recovery and break-glass. A typo in any of them would lock the account for good. The proof is bound to network, account and algorithm, under its own ML-DSA context.

**7. Allowances are per token.** A single number can't add XLM to USDC. `approve` isn't a "spend" either: an approval outlives the lockdown that should have stopped it, so it needs the PQ key.

**8. Break-glass can do exactly one thing.** The hash-based signature only authorizes `breakglass_rotate`, which installs a new key and a new sheet and cancels any pending recovery. That is also how it vetoes: a separate "veto" use would have revealed parts of a one-time key and left the sheet active. Every root ever committed is refused from then on.

**9. Recovery always ends in PostQuantum** and deletes the Ed25519 key and all sessions. Whoever triggered the recovery may hold them.

**10. A canary payout can't block the alarm.** If the bounty transfer fails, the canary still trips and anyone can retry the payout with `claim()`.

**11. The sponsor simulates in strict mode.** Soroban's default simulation *adds* any authorization the transaction source could give. For a relayer that is fatal: a stranger submits "transfer the sponsor's XLM to me" without a signature, and the relayer signs it. Strict mode, a ban on source-account credentials and a fee ceiling prevent this.

**12. Only the canary we can vouch for announces a break.** Anyone can deploy a canary for a key they hold. The watchtower reports those as a possible simulation, not as "Ed25519 is broken".

**13. One canary contract for two curves.** The length of the target key picks the curve: 32 bytes for Ed25519, 65 for P-256. Any other length is refused at deployment, because a canary with an unusable key could never trip and would look alive forever.

**14. The OpenZeppelin policy counts signers, not signatures.** After a trip, only signers behind a verifier that the account listed as post-quantum count. `install` refuses a setup without enough of those, so a trip can't lock an account out for good. The ML-DSA verifier has its own context string, so a signature made for a `quanta-account` is worthless there, and the other way round.

**15. A guardian's browser refuses to sign anything but the request on display.** A request code comes from someone else. The page decodes it, and rejects it unless every entry authorizes exactly one of two calls with exactly the arguments shown, and nothing underneath. A request that would also install a new recovery sheet is refused: the sheet is a second key, and someone passing the code along could have added their own.

## Version 2

**16. The delay belongs to the sum, not to the payment.** A thief who may not send 1,000 at once would send ten times 100. So the delay grows with everything of that token that is already waiting: 6 hours at first, a day once the sum passes ten daily budgets, three days once it passes half of the balance. A payment to the haven or a trusted address waits 6 hours.

**17. One instant budget per token, shared by all keys.** Separate budgets would add up, and a thief who holds two keys would take both.

**18. Tightening works at once, loosening waits.** Pinning, freezing, lowering a budget and calling something off are instant. A new haven, new guardians or a higher budget wait for days, in which a colder key can call them off.

**19. Two epochs.** `it wasn't me` voids signatures. With a single counter, a thief with the Ed25519 key could keep voiding the owner's ML-DSA signatures. So each key can only void its own level and those below. The break-glass sheet is bound to no epoch, because it must work in exactly the moment when someone is playing with them.

**20. Every deadline uses two clocks.** Ledgers can close much faster than five seconds since CAP-88, so a count of ledgers alone could run out early. A deadline has passed only when both the time and the ledger number have.

**21. An account in dispute can only pay its haven.** If the owner's key and the guardians keep overruling each other, one of the two is a thief, and the contract can't know which. For 30 days money can go to the haven only, and in that time anyone may send it there. Only the sheet ends a dispute earlier.

**22. Only guardians let a queued payment go early.** The owner's key can't, because it may be the stolen one.

**23. A rescue by someone else doesn't void the owner's signatures.** Sweeping by a helper or a stranger moves money to the haven and changes nothing else. Otherwise a helper could disturb the owner at will.

**24. Pinned unless you ask for more.** An account runs fixed code by default. Following a registry is a choice, with rules the account checks itself. Anybody may make an account apply its own rules, so nobody has to be awake.

**25. Auditors can't approve late.** Approvals close when a release is scheduled. Otherwise a council could announce a release with no approval and add one in the last minute.

**26. A replay judges a release, not a diff.** `dar` asks the old and the new code thousands of the same questions and lists each no that became a yes. The bad release of our drill differs in one missing check. The replay finds 98 such answers.

**27. The network takes an account that never sent anything for one that has been silent forever.** We found this while testing dormancy plans: such an account has no last activity, so a plan for "a year of silence" would be valid at once. The SDK refuses to write one. For the same reason, an owner who only approves calls that a sponsor sends looks silent.

**28. A freeze buys a day, and people sleep longer.** The Sentinel may freeze once a week. An owner who is away for three days would still lose the queue. So it has a last step: when the Ed25519 key is emptying the account and one day is left, it moves the money to the owner's haven. It can do that only if the owner gave it the right, and the worst a false alarm does is put the owner's money in the owner's own cold account. An owner who really wants to move that much starts the payment with the ML-DSA key, and the Sentinel leaves it alone.

**29. In two-key mode, silence means that nothing happens.** Until now every defence of version 2 ended with "if somebody notices in time". So an owner can ask that money for an unknown address needs two different kinds of key. The Ed25519 key alone then pays nobody, not even small amounts, and a queued theft that nobody notices just runs out. The haven and trusted addresses are exempt, because the owner named them in advance and after a delay. It is a choice and not the default, because it makes every new recipient more work.

**30. A key can't turn the second one off quickly.** With the mode on, every change by the owner's key that loosens something waits at least 14 days, not only the switch itself. Otherwise a thief would name themself a trusted address after three.

**31. A second key has to be a second signature.** A caller says which key they act for, and the ML-DSA key could always act for the weaker one. For cancelling that is harmless. For agreeing it isn't: one stolen key would have counted as two. We found this in our own review, hours after writing it. Now paying in the name of the Ed25519 key needs its signature.

**32. The Lifeboat is a race, and we say so.** Only the protocol can make a `G…` account safe. We could have waited for CAP-72. A contract that carries the money away when a canary trips is worse than that, and it exists today. It can send to one address only, has no admin, and lets anyone do the rescue, because the owner may be asleep and our server may be down.

**33. A distress call pays nothing.** Whoever carries a Lifeboat after a canary trip may earn up to 1%. After a distress call nobody does, or a crew could earn money by calling it.

**34. The backup watchtower knows nothing and needs nothing.** It runs on GitHub's schedule without a secret, finds boarded accounts from the ledger, and lets Friendbot pay the fees. So it can be copied by anyone, and nobody can blackmail it.

## Version 3

**35. The account judges meanings, because signatures can't.** In most thefts since 2022 the right key signed. More signers wouldn't have helped, since they all looked at the same screen. So the rules stand where nobody can lie to them: in the account, about the request itself and about real balances.

**36. A trap must not be recognizable, not even by simulation.** The plan marked honey keys in storage. All storage is public and simulating is free, so a thief could have asked the chain which keys are traps. Every mandate now carries a tag that looks random, and only the owner knows which have a secret behind them. The price: the trap doesn't close by itself. Someone with the secret has to open it, within the rest that follows the first use of *every* mandate.

**37. The breaker counts against the budget, not the balance.** A share of the balance needs a balance from this morning, which nobody can prove, and a thief could pay money in first. Only a colder key can raise the budget.

**38. The payment that trips the breaker goes through.** Refusing it undoes everything in the call, the freeze included. So the account pays, and then freezes. The loss is one payment, and the design says so.

**39. Known means paid by a colder key.** If any payment made an address known, a thief would pay themself one stroop first.

**40. The second program is written in another language, by the specification.** A verifier that shares the app's code shares its mistakes and its supply chain. `qs-verify` has two decoders of its own, computes the danger flags without looking at the contract's code, and the account checks that it found at least the same ones.

**41. The verifier can only say no.** Its signature alone does nothing. If it is stolen, the owner loses the second look and no money.

**42. A new verifier waits like a loosening.** It sounds like more safety. But a thief could name their own, and lock the owner out of their own account.

**43. `execute` compares real balances and trusts no simulation.** A contract can tell whether it is being simulated. It can't change what the token contract says afterwards.

**44. After a recovery, the money goes to the haven.** Guardians can be fooled by a fake voice. Then the new key belongs to the thief, but the money is in a place whose keys the guardians never had, and for 30 days no rule can be loosened.

**45. The lab shows what is still lost.** A table of zeros would look better, and nobody should believe it.

## Practical

- **Sessions** are "classical" because of their key type, not because of a flag someone could set wrong. ML-DSA sessions survive lockdown; Ed25519 sessions don't.
- **An account can be born Armed** in one transaction, so there is never a moment without a committed PQ key.
- **WOTS, not Lamport:** verification costs about 3% of the CPU limit, with a 2,144-byte signature instead of about 16 KB.
- **ML-DSA-65** (NIST category 3) is the default. 44 and 87 are supported.
- **No upgrades and no admin** in any contract of version 1. A new version means a new factory. For version 2 see decision 24.

## Known limits

- An Armed account can lose its remaining Ed25519 allowance until lockdown. `quantum_at_risk()` returns that number.
- If guardians are off and the owner loses the ML-DSA key *and* the break-glass phrase, nobody can recover the account.
- v2: whatever fits into the instant budget is gone before anyone can react. Everything else is safe only if somebody looks before the delay ends, or if two-key mode is on.
- v2: the haven receives tokens. A deposit in a lending protocol has to be withdrawn first, and a token that refuses the transfer stays behind.
- v2: if a thief has the owner's key, a majority of the guardians and the sheet, nothing is left to stop them.
- v2: accounts of version 1 can't become version 2. They have no upgrade function. The balance has to move.
- The contracts have not been audited.
