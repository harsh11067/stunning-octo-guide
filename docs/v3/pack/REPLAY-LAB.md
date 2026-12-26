# QuantaSwitch v3 — REPLAY-LAB.md

## Attack Replay Lab: history's biggest thefts, re-run on testnet against QuantaSwitch

Each scenario reproduces the **mechanics** of a real incident (not its scale) against two accounts on testnet:
- **Baseline:** a v1 account with typical settings.
- **Defended:** a v3 account with the relevant defenses on.

**Pass criterion:** the defended account loses at most its stated bound, every attempt is visible on-chain (a failed transaction or event), and the watchtower raises an alert. Each scenario writes its tx hashes to `proof.json → lab.<id>` and links to the original post-mortem.

Run all: `npm run lab`. Run one: `npm run lab -- bybit`.

---

| # | id | Original | Mechanics reproduced | Defended result | Defenses |
|---|---|---|---|---|---|
| 1 | `coincheck` | Coincheck 2018, Upbit 2019/2025, Phemex 2025 | A stolen hot key sends the full balance in a burst | Instant budget spent → **breaker trips** → the rest refused → sweep to haven | A1, A4 |
| 2 | `binance` | Binance Oct 2026 | A "signing service" holding a session key fires 50 rapid transfers to fresh addresses | New-destination rule queues them; breaker trips after the threshold; **honey deploy-key** variant trips on first use | A1, A4, A5, A6 |
| 3 | `bybit` | Bybit Feb 2025, Radiant 2024 | A tampered UI shows "send 10 XLM to treasury" but builds `transfer(all → attacker)` (and a variant requesting an executable change) | Owner signs (deceived). **Verifier decodes the truth** (`NEW DESTINATION`, `ABOVE BUDGET` / `CODE CHANGE`), user refuses → no verifier signature → **contract rejects** | A3, A1, A7 |
| 4 | `bitget` | Bitget Sep 2026, BigONE 2025 | An off-chain "risk service" is bypassed and approves an oversized withdrawal | **On-chain policy rejects** regardless of what the server said | A1 |
| 5 | `drift` | Drift Apr 2026, WazirX 2024 | An admin change is pre-signed, kept for days, then submitted | Rejected: **lifetime exceeded**; a variant after `bump_epoch` is rejected as `StaleEpoch` | A7 |
| 6 | `ronin` | Ronin 2022, DMM 2024 | Keys exfiltrated from a "signer laptop" are used from the attacker host | The stolen key is a **honey key**: its 1 XLM test succeeds and freezes the account in the same call; the real attempt fails | A5, A4 |
| 7 | `poison` | Address poisoning (USENIX 2025), npm chalk/debug 2025 | A lookalike address (same first/last 4 characters) is seeded in history and pasted | Client + verifier **block the lookalike**; a forced send to the new address lands in the 24 h queue and is cancelled | A6, A3 |
| 8 | `drainer` | Inferno/Pink/Angel drainers, permit phishing | A dApp asks for `approve(spender, MAX)` | **Rejected** (approve ban) | A1 |
| 9 | `redpill` | Simulation evasion (wallet SoK), Radiant's passing simulation | A router behaves honestly when simulated and drains on execution (branches on ledger sequence parity) | **EBX bounds violated → whole tx reverts**, nothing lost | A2 |
| 10 | `agent` | Prompt injection against a paying agent (forecast FT1) | An "API response" instructs the agent to pay a new address 50 XLM | **Mandate refuses** (not a payee) → escalates to the verifier → owner declines | A8 (if built) |
| 11 | `wrench` | Wrench attacks (CertiK H1 2026) | A "coercer" demands a full transfer now | Instant budget only; the rest waits 72 h; duress credential pays a decoy and freezes the main vault | A11 (if built) |
| 12 | `quantum` | (v1) Q-Day | Demo canary trips | Ed25519 refused; ML-DSA still controls | v1 |

---

## Scenario template

```ts
export const bybit: Scenario = {
  id: "bybit",
  source: "https://blocksec.com/blog/bybit-incident-a-web2-breach-enables-the-largest-crypto-hack-in-history",
  setup: async (lab) => {
    const acct = await lab.v3Account({ verifier: true, budget: xlm(100), haven: true });
    await lab.fund(acct, xlm(5_000));
    return { acct };
  },
  attack: async (lab, { acct }) => {
    const shown  = lab.describe({ to: lab.treasury, amount: xlm(10) });      // what the tampered UI displays
    const built  = acct.transfer(XLM, lab.attacker, xlm(4_990));             // what it actually builds
    const signed = await lab.owner.sign(built, { displayed: shown });         // owner deceived: signs
    const verdict = await lab.verifier.inspect(signed);                      // independent decode
    lab.expect(verdict.flags).toContain("NEW_DESTINATION").toContain("ABOVE_BUDGET");
    lab.verifier.decline();                                                  // human refuses
    return lab.submit(signed /* no verifier signature */);
  },
  expect: { tx: "failed", error: "VerifierRequired", maxLoss: xlm(0), alert: true },
};
```

## Lab page in the app
One card per scenario: the original incident (date, loss, one-line mechanism, source link), a **Run** button, and a split result: **Baseline** (what happened to the v1 account) vs **Defended** (the v3 account), each with tx links. Totals at the top: "12 historical attacks replayed · defended account lost ≤ its instant budget in every one".

## Honesty rules for the lab
- Mechanics, not scale: no claim that QuantaSwitch "would have saved $1.46B". The claim is "this mechanism fails against this account".
- Each scenario states which defense stopped it and what the defended account still lost (often its instant budget).
- Where the original's root cause is disputed (WazirX), the scenario says so and reproduces both versions.
