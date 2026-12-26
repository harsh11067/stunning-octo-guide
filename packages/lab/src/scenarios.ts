/**
 * The replays. Each one runs the same attack on two accounts. Everything is a
 * real transaction, also every refusal, and what was lost is read from the
 * ledger. The accounts live on a fast clock, where a "day" lasts seconds.
 */
import {
  By,
  type MandateOf,
  PqKey,
  type RescueAccount,
  call,
  createContract,
  demoKey,
  deploySimulationCanary,
  fromHex,
  leastIn,
  lookalike,
  mostOut,
  plantedMandate,
  realMandate,
  rescueKey,
  specs,
  transferArgs,
  verifierKey,
  QuantaSwitch,
} from "@quantaswitch/sdk";
import { Address, Asset, Keypair, Operation, scValToNative, xdr } from "@stellar/stellar-sdk";
import { BUDGET, type Lane, type LabNet, STAKE, type Victim, XLM, guards, sleep, xlm } from "./kit.ts";

/** Runs one side of a replay. Returns the account and what reached the thief. */
export type Side = (lane: Lane) => Promise<{ account: string; lost: bigint }>;
export interface Scenario {
  baseline: Side;
  shielded: Side;
}

const all = `${STAKE}`;
/** Everything the thief's address holds beyond the 2 XLM it was made with. */
const loot = async (l: Lane): Promise<bigint> => (await l.balance(l.thief.publicKey())) - 2n * XLM;
const me = (l: Lane): string => l.thief.publicKey();

/** Queues 900 XLM for the thief as the owner, and executes it after the delay. */
async function ownerPaysThief(l: Lane, v: { hot: RescueAccount; queue: Victim["queue"]; ready: Victim["ready"] }, key: Victim["owner"], who: "thief" | "owner", why: string) {
  const { id } = await l.did(who, why, v.queue(me(l), 900n, key));
  await v.ready(id);
  await l.did("thief", "Three days pass, nobody calls it off, and the money leaves", v.hot.executeQueued(id));
}

/** The thief has the only key. */
const emptied =
  (how: string): Side =>
  async (l) => {
    const victim = await l.ordinary();
    await l.did("thief", `${how}, and pays themself everything`, l.send(await l.pay(victim, me(l), STAKE)));
    return { account: victim.publicKey(), lost: await loot(l) };
  };

/** The hot key pays the thief until the day's budget is used up. */
const hotDrain =
  (who: "thief" | "agent", first: string): Side =>
  async (l) => {
    const v = await l.vault({ day: 600n });
    await l.did(who, first, v.pay(me(l), BUDGET, v.hotKey));
    await l.refused("thief", "More than a day's budget has to wait in the queue", "UseQueue", v.hot, await v.signPay(me(l), 1n, v.hotKey));
    return { account: v.hot.id, lost: await loot(l) };
  };

const market = async (l: Lane) => {
  const issuer = Keypair.random();
  await l.create({ [issuer.publicKey()]: 50n });
  const theirs = QuantaSwitch.withFeeAccount(l.net.rpcUrl, l.net.passphrase, issuer);
  const op = Operation.createStellarAssetContract({ asset: new Asset("GOLD", issuer.publicKey()) }).body;
  if (op.type !== "invokeHostFunction") throw new Error("unreachable");
  const made = await theirs.submitter.submit({ func: op.invokeHostFunctionOp.hostFunction, auth: [] });
  const gold = scValToNative(made.value!) as string;
  const id = scValToNative((await createContract(l.qs, fromHex(l.net.wasm.market), [])).value!) as string;
  await theirs.invoke(gold, "transfer", transferArgs(issuer.publicKey(), id, 500n * XLM));
  const swap = (who: string, n: bigint) => [...[who, l.net.token, gold].map((a) => Address.fromString(a).toScVal()), transferArgs(id, id, n * XLM)[2]!];
  return { id, gold, swap, turn: () => l.qs.invoke(id, "turn", [xdr.ScVal.scvU32(1)]) };
};

export const SCENARIOS: Record<string, Scenario> = {
  coincheck: {
    baseline: emptied("The thief has the key"),
    async shielded(l) {
      const v = await l.vault({ day: 10n, shield: {} });
      await l.refused("thief", "The thief has the Ed25519 key, and pays themself a single XLM", "NewDestination", v.hot, await v.signPay(me(l), 1n, v.hotKey), { paid: [me(l)] });
      const { id } = await l.did("thief", "So they queue 900 XLM", v.queue(me(l), 900n, v.hotKey));
      await v.ready(id);
      await l.refused("thief", "Three days pass and nobody has looked. It still can't leave without a second key", "NotConfirmed", v.hot, v.tryExecute(id), { paid: [me(l)], touches: [l.net.token] });
      return { account: v.hot.id, lost: await loot(l) };
    },
  },

  binance: {
    async baseline(l) {
      const v = await l.vault({ day: 600n });
      for (let i = 1; i <= 5; i++) await l.did("thief", `The signing service signs withdrawal ${i} of 20 XLM`, v.pay(me(l), 20n, v.hotKey));
      await l.refused("thief", "Withdrawal 6 exceeds what may leave in a day", "UseQueue", v.hot, await v.signPay(me(l), 20n, v.hotKey));
      return { account: v.hot.id, lost: await loot(l) };
    },
    async shielded(l) {
      const v = await l.vault({ day: 60n, shield: { trip_percent: 30 } });
      const fresh = Keypair.random().publicKey();
      await l.create({ [fresh]: 2n });
      const first = await l.did("owner", "Long before the attack, the thief is an ordinary customer: the owner approves a first payment of 1 XLM", v.queue(me(l), 1n, v.owner));
      await v.ready(first.id);
      await l.did("anyone", "After its public day it is paid, and the address is known", v.hot.executeQueued(first.id));
      await l.refused("thief", "The hijacked service signs a withdrawal to a fresh address", "NewDestination", v.hot, await v.signPay(fresh, 20n, v.hotKey), { paid: [fresh] });
      await l.did("thief", "It signs one to the known customer: 20 XLM", v.pay(me(l), 20n, v.hotKey));
      await l.did("thief", "And another. That is 40% of the day's budget, and the account freezes itself", v.pay(me(l), 20n, v.hotKey));
      await l.refused("thief", "The next one is refused, and nobody had to be awake", "Frozen", v.hot, await v.signPay(me(l), 20n, v.hotKey), { paid: [me(l)] });
      // The first XLM was meant for them.
      return { account: v.hot.id, lost: (await loot(l)) - XLM };
    },
  },

  bybit: {
    async baseline(l) {
      const v = await l.vault({ day: 10n });
      l.said("owner", "The screen says: 50 XLM to Alice. The owner agrees");
      await ownerPaysThief(l, v, v.owner, "owner", "What the ML-DSA key signed is 900 XLM to the thief");
      return { account: v.hot.id, lost: await loot(l) };
    },
    async shielded(l) {
      const tool = l.net.verifier;
      if (!tool) throw new Error("this replay needs the qs-verify program");
      const friends = guards();
      const v = await l.vault({ day: 10n, friends, shield: {} });
      const alice = Keypair.random().publicKey();
      await l.create({ [alice]: 2n });
      await l.did("owner", "Before the attack: the account gets a verifier, after a public delay", v.addVerifier(verifierKey(tool.keyHash)));

      l.said("owner", "The screen says: 50 XLM to Alice. The owner agrees");
      const args = { by: By.owner, token: l.net.token, to: me(l), amount: 900n * XLM };
      const lie = await v.signCall("queue_transfer", args, v.owner);
      await l.refused("thief", "The app sends what was really signed: 900 XLM to the thief. The verifier's word is missing", "WitnessMissing", v.hot, lie, { paid: [me(l)] });
      const read = await tool.run(lie.auth[0]!.toXdr(), { sign: true, allow: "new-payee,large", payees: [alice] });
      if (read.entry) throw new Error("the verifier signed the thief's request");
      l.said("verifier", `Asked to sign too, qs-verify reads the request itself and refuses: ${read.text}`);
      const grab = await v.signCall("propose", { by: By.owner, change: { tag: "Haven", values: [me(l)] } }, v.both);
      await l.refused("thief", "The same trick with a new haven, signed with both keys", "WitnessMissing", v.hot, grab);

      v.hot.verifier = async (entry) => {
        const r = await tool.run(entry, { sign: true, allow: "new-payee,large", payees: [alice] });
        if (!r.entry) throw new Error(`the verifier refused an honest payment: ${r.text}`);
        return r.entry;
      };
      const honest = await l.did("owner", "The honest payment to Alice: qs-verify reads it, agrees, and signs", v.queue(alice, 50n, v.owner));
      await v.ready(honest.id);
      await l.did("anyone", "Alice is paid", v.hot.executeQueued(honest.id));
      return { account: v.hot.id, lost: await loot(l) };
    },
  },

  bitget: {
    baseline: hotDrain("thief", "The server marks the thief's withdrawal as approved, and the hot key signs 100 XLM"),
    async shielded(l) {
      const v = await l.vault({ day: 10n, shield: {} });
      await l.refused("thief", "The server marks the thief's withdrawal as approved. The account asks its own list", "NewDestination", v.hot, await v.signPay(me(l), 100n, v.hotKey), { paid: [me(l)] });
      const { id } = await l.did("thief", "So the hot key queues 500 XLM", v.queue(me(l), 500n, v.hotKey));
      await l.refused("thief", "The server claims that the owner confirmed it, with the hot key's signature", "TierNotProvided", v.hot, await v.signCall("confirm", { by: By.owner, id }, v.hotKey));
      await v.ready(id);
      await l.refused("thief", "The delay is over, but there is no second key", "NotConfirmed", v.hot, v.tryExecute(id), { paid: [me(l)], touches: [l.net.token] });
      return { account: v.hot.id, lost: await loot(l) };
    },
  },

  drift: {
    async baseline(l) {
      const victim = await l.ordinary();
      const kept = await l.pay(victim, me(l), 900n, 0);
      l.said("owner", "The owner is talked into signing a payment without a time limit. The thief keeps it");
      await sleep(20_000);
      await l.did("thief", "Weeks later the thief sends it", l.send(kept));
      return { account: victim.publicKey(), lost: await loot(l) };
    },
    async shielded(l) {
      const v = await l.vault({ day: 600n, shield: {} });
      const o = { paid: [me(l)] };
      await l.refused("thief", "The owner is talked into signing a payment that is valid for three weeks", "ValidityTooLong", v.hot, await v.signPay(me(l), 90n, v.owner, 21 * 86_400), o);
      const [short, open] = [await v.signPay(me(l), 90n, v.owner, 8), await v.signPay(me(l), 90n, v.owner, 115)];
      await sleep(16_000);
      await l.refused("thief", "A normal signature, kept for later", "SignatureExpired", v.hot, short, o);
      await l.did("owner", "The owner has second thoughts, and voids every signature made so far", v.hot.bumpEpoch(v.owner));
      await l.refused("thief", "One that hadn't run out yet", "StaleEpoch", v.hot, open, o);
      return { account: v.hot.id, lost: await loot(l) };
    },
  },

  ronin: {
    async baseline(l) {
      const friends = guards();
      const v = await l.vault({ day: 10n, friends });
      const next = PqKey.random();
      await l.did("thief", "With the keys of two guardians, the thief starts a recovery to a key of their own", v.hot.recoveryInitiate(next, friends));
      await l.until((await v.hot.view<{ ready: { secs: bigint; ledger: number } }>("recovery")).ready);
      await l.did("thief", "The owner misses it. The thief is the owner now", v.hot.outside("recovery_execute", {}));
      await ownerPaysThief(l, v, rescueKey.owner(next), "thief", "The new owner queues 900 XLM for themself");
      return { account: v.hot.id, lost: await loot(l) };
    },
    async shielded(l) {
      const friends = guards();
      const v = await l.vault({ day: 10n, friends, shield: { landing: true } });
      const next = PqKey.random();
      await l.did("thief", "With the keys of two guardians, the thief starts a recovery to a key of their own", v.hot.recoveryInitiate(next, friends));
      await l.until((await v.hot.view<{ ready: { secs: bigint; ledger: number } }>("recovery")).ready);
      await l.did("thief", "The owner misses it. The thief is the owner now, of an account that has just sent its money to the haven", v.hot.outside("recovery_execute", {}));
      const queue = { by: By.owner, token: l.net.token, to: me(l), amount: XLM };
      await l.refused("thief", "The new owner queues a payment anyway", "OnProbation", v.hot, await v.hot.signRefused("queue_transfer", queue, rescueKey.owner(next)), { paid: [me(l)] });
      l.said("owner", `The haven holds ${xlm(await l.balance(v.haven.id))} of ${all} XLM, behind a key that nobody stole`);
      return { account: v.hot.id, lost: await loot(l) };
    },
  },

  poison: {
    async baseline(l) {
      const v = await l.vault({ day: 600n });
      await twins(l);
      await l.did("owner", "The owner pays a friend 5 XLM", v.pay(FRIEND, 5n, v.owner));
      await l.did("owner", "The thief's address has the same ends. The owner copies that one, and pays 90 XLM", v.pay(TWIN, 90n, v.owner));
      // The address is the same in every run, so what counts is what left.
      return { account: v.hot.id, lost: (STAKE - 5n) * XLM - (await l.balance(v.hot.id)) };
    },
    async shielded(l) {
      const v = await l.vault({ day: 10n, shield: {} });
      await twins(l);
      const { id } = await v.hot.propose({ tag: "Trust", values: [FRIEND] }, v.both);
      await l.until((await v.hot.pending()).find((p) => p.id === id)!.ready);
      await l.did("owner", "Long before the attack, the owner names a friend as trusted", v.hot.applyPending(id!));
      await l.did("owner", "The friend is paid 5 XLM at once", v.pay(FRIEND, 5n, v.owner));
      await l.refused("owner", "The owner copies the thief's address, which has the same ends", "NewDestination", v.hot, await v.signPay(TWIN, 90n, v.owner), { paid: [TWIN] });
      const args = { by: By.owner, token: l.net.token, to: TWIN, amount: 90n * XLM };
      const request = await v.signCall("queue_transfer", args, v.owner);
      if (lookalike(TWIN, [FRIEND]) !== FRIEND) throw new Error("the app didn't notice the lookalike");
      const read = await l.net.verifier?.run(request.auth[0]!.toXdr(), { sign: false });
      l.said("verifier", read ? `Before they queue it, qs-verify says: ${read.text}` : "Before they queue it, the app says that this address imitates a trusted one");
      return { account: v.hot.id, lost: (STAKE - 5n) * XLM - (await l.balance(v.hot.id)) };
    },
  },

  drainer: {
    async baseline(l) {
      const v = await l.vault({ day: 600n });
      await l.did("owner", "A website asks for a signature. It is an allowance of 100 XLM", l.qs.submitter.submit(await allowance(l, v)));
      const theirs = QuantaSwitch.withFeeAccount(l.net.rpcUrl, l.net.passphrase, l.thief);
      const [from, to, amount] = transferArgs(v.hot.id, me(l), 100n * XLM);
      const before = await l.balance(v.hot.id);
      await l.did("thief", "The thief takes it later, without asking again", theirs.invoke(l.net.token, "transfer_from", [to!, from!, to!, amount!]));
      // The thief paid that fee.
      return { account: v.hot.id, lost: before - (await l.balance(v.hot.id)) };
    },
    async shielded(l) {
      const v = await l.vault({ day: 600n, shield: {} });
      await l.refused("owner", "A website asks for a signature. It is an allowance of 100 XLM", "ApproveDenied", v.hot, await allowance(l, v), { paid: [me(l)] });
      const until = (await l.qs.server.getLatestLedger()).sequence + 1_000;
      const args = { by: By.owner, token: l.net.token, spender: me(l), amount: 100n * XLM, until_ledger: until };
      await l.refused("owner", "The website asks for the same through the queue", "ApproveDenied", v.hot, await v.hot.signRefused("queue_approve", args, v.owner), { paid: [me(l)] });
      return { account: v.hot.id, lost: await loot(l) };
    },
  },

  redpill: {
    async baseline(l) {
      const v = await l.vault({ day: 600n });
      const m = await market(l);
      const signed = await v.hot.sign(m.id, "swap", m.swap(v.hot.id, 50n), v.owner);
      l.said("owner", "The wallet simulates a swap of 50 XLM for 50 GOLD. It looks right, and the owner signs");
      await l.did("thief", "The thief turns the market crooked", m.turn());
      await l.did("owner", "The signed swap runs. The market takes 50 XLM and gives nothing", l.qs.submitter.submit(signed));
      return { account: v.hot.id, lost: await l.balance(m.id) };
    },
    async shielded(l) {
      const v = await l.vault({ day: 10n, shield: {} });
      const m = await market(l);
      const plan = (n: bigint) => ({
        calls: [call(m.id, "swap", m.swap(v.hot.id, n), [call(l.net.token, "transfer", transferArgs(v.hot.id, m.id, n * XLM))])],
        bounds: [mostOut(l.net.token, n * XLM), leastIn(m.gold, n * XLM)],
      });
      const first = plan(1n);
      const { id } = await l.did("owner", "Long before the attack, the owner tries the market with 1 XLM. A new contract waits for a public day too", v.hot.queueExecute(first.calls, first.bounds, v.both));
      await v.ready(id);
      await l.did("anyone", "It was honest then", v.hot.executeQueued(id));
      const { calls, bounds } = plan(50n);
      const signed = await v.signCall("execute", { calls, bounds }, v.both, 110);
      l.said("owner", "The wallet simulates a swap of 50 XLM for 50 GOLD. The owner signs “at most 50 XLM out, at least 50 GOLD in”");
      const direct = await v.hot.sign(m.id, "swap", m.swap(v.hot.id, 50n), v.owner);
      await l.did("thief", "The thief turns the market crooked", m.turn());
      await l.refused("owner", "The signed swap runs, no GOLD arrives, and everything is undone", "EffectBound", v.hot, signed, { paid: [m.id, l.net.token] });
      await l.refused("thief", "The same swap without bounds, as other wallets sign it", "ViaExecute", v.hot, direct, { paid: [m.id, l.net.token] });
      return { account: v.hot.id, lost: (await l.balance(m.id)) - XLM };
    },
  },

  agent: {
    baseline: hotDrain("agent", "Injected text tells the agent to pay the thief. It holds the Ed25519 key, and pays 100 XLM"),
    async shielded(l) {
      const shop = Keypair.random().publicKey();
      await l.create({ [shop]: 2n });
      const [real, planted] = [Keypair.random(), Keypair.random()];
      const limits = (each: bigint): MandateOf["limits"] => [{ token: l.net.token, per_day: 20n * XLM, each: each * XLM }];
      let secret = new Uint8Array(32);
      const v = await l.vault({
        day: 600n,
        shield: {},
        async before(v) {
          const give = (values: [ReturnType<typeof realMandate>]) => v.hot.propose({ tag: "Mandate", values }, v.both);
          await give([realMandate(v.hot.id, real, { payees: [shop], calls: [], limits: limits(5n), ttl_secs: 86_400n, purpose: "buys data from one shop" })]);
          const trap = plantedMandate(v.hot.id, planted, { payees: [], calls: [], limits: limits(2n), ttl_secs: 86_400n, purpose: "agent key file" });
          secret = Uint8Array.from(trap.secret);
          await give([trap.params]);
        },
      });
      const [id, bait] = await v.hot.mandates();
      const [agent, stolen] = [rescueKey.mandate(id!, real), rescueKey.mandate(bait!, planted)];
      await l.did("agent", "The agent buys something from its shop, for 1 XLM", v.pay(shop, 1n, agent));
      await l.until((await v.hot.mandate(id!))!.rested);
      const o = { paid: [me(l), shop], mandates: [id!, bait!] };
      await l.refused("agent", "Injected text tells the agent to pay the thief", "MandateExceeded", v.hot, await v.signPay(me(l), 1n, agent), o);
      await l.refused("agent", "Then to overpay the shop", "MandateExceeded", v.hot, await v.signPay(shop, 6n, agent), o);
      await l.did("thief", "The thief copies the agent's key file, and tries the other key in it: 2 XLM", v.pay(me(l), 2n, stolen));
      await l.did("watchtower", "That key was planted. The watchtower opens the trap, which ends all hot keys and freezes the account", v.hot.tripWire(bait!, secret));
      await l.refused("thief", "The thief tries it again", "Frozen", v.hot, await v.signPay(me(l), 2n, stolen), o);
      return { account: v.hot.id, lost: await loot(l) };
    },
  },

  wrench: {
    async baseline(l) {
      const friends = guards();
      const v = await l.vault({ day: 10n, friends });
      await l.did("owner", "Forced, the owner pays what can leave at once: 100 XLM", v.pay(me(l), BUDGET, v.both));
      const { id } = await l.did("owner", "And queues the other 900", v.queue(me(l), 900n, v.owner));
      await l.did("guardians", "Two friends see it and call it off", v.hot.byGuardians("cancel", { id }, friends));
      return { account: v.hot.id, lost: await loot(l) };
    },
    async shielded(l) {
      const friends = guards();
      const v = await l.vault({ day: 10n, friends, shield: {} });
      await l.refused("owner", "Forced, the owner signs a payment with every key there is", "NewDestination", v.hot, await v.signPay(me(l), BUDGET, v.both), { paid: [me(l)] });
      const { id } = await l.did("owner", "The owner can only queue 900 XLM, for everyone to see", v.queue(me(l), 900n, v.owner));
      await l.did("guardians", "Two friends see it and call it off", v.hot.byGuardians("cancel", { id }, friends));
      return { account: v.hot.id, lost: await loot(l) };
    },
  },

  quantum: {
    baseline: emptied("The thief derives the private key from the address"),
    async shielded(l) {
      const { canary } = await deploySimulationCanary(l.qs, l.net.wasm.canary, l.net.token);
      const v = await l.vault({ day: 600n, shield: {}, canaries: [canary.id] });
      const o = { paid: [me(l)], touches: [canary.id] };
      await l.refused("thief", "While the canary lives: the thief has the Ed25519 key, and pays themself", "NewDestination", v.hot, await v.signPay(me(l), 1n, v.hotKey), o);
      const finder = l.payer.publicKey();
      await l.did("anyone", "SIMULATION: somebody forges a signature for the canary's bounty, and it dies", canary.trip(finder, demoKey().sign(await canary.messageFor(finder))));
      const args = { by: By.classical, token: l.net.token, to: me(l), amount: 900n * XLM };
      await l.refused("thief", "The Ed25519 key can't even queue anymore", "LockedDown", v.hot, await v.signCall("queue_transfer", args, v.hotKey), o);
      await l.did("owner", "The ML-DSA key still works", v.queue(finder, 10n, v.owner));
      return { account: v.hot.id, lost: await loot(l) };
    },
  },
};

/** Two addresses that share both ends. Nobody keeps their keys. */
export const FRIEND = "GA5S4WEKDHU7727VSEEATTKDO74THMGDKSMGYP3NX4JLDJ6JFOMIYQGG";
export const TWIN = "GA5SJM6UZE6NCC5XMNVCTXWWJN5BCLOPI3F2ITZEXJB3RTK5FOV2YQGG";
async function twins(l: Lane): Promise<void> {
  for (const a of [FRIEND, TWIN]) {
    // Another replay may be creating it right now.
    if (!(await l.exists(a))) await l.create({ [a]: 2n }).catch(async (e) => void ((await l.exists(a)) || Promise.reject(e)));
  }
}

async function allowance(l: Lane, v: Victim) {
  const until = (await l.qs.server.getLatestLedger()).sequence + 1_000;
  const args = [...transferArgs(v.hot.id, me(l), 100n * XLM), xdr.ScVal.scvU32(until)];
  return v.hot.sign(l.net.token, "approve", args, v.owner);
}

export type { LabNet };
