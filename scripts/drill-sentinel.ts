/**
 * The real watchtower against a real theft on testnet, about a minute. It finds
 * the new account by itself, sees the thief empty it, freezes it and reports.
 * The owner does nothing until the end.
 */
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { ANY_RELEASE, CAN, PqKey, RescueFactory, type RescueInit, guardianCommitment, landRefusal, rescueKey, rescueKeys, transferArgs } from "../packages/sdk/src/index.ts";
import { RpcChain } from "../packages/watchtower/src/chain.ts";
import { type Alert, Sentinel, Watchtower } from "../packages/watchtower/src/index.ts";
import { SqliteStore } from "../packages/watchtower/src/store.ts";
import { RpcVaults } from "../packages/watchtower/src/vaults.ts";
import { PASSPHRASE, XLM, freshClient, loadDeployments, loadV2, server } from "./lib.ts";

const d = loadDeployments();
const v2 = loadV2();
const token = d.native_token;
const seed = () => crypto.getRandomValues(new Uint8Array(32));
const say = (what: string, tx?: string) => console.log(`✔ ${what}${tx ? `\n  https://stellar.expert/explorer/testnet/tx/${tx}` : ""}`);

const [{ qs, payer }, tower] = await Promise.all([freshClient(), freshClient()]);
const [ed, thief, guard] = [Keypair.random(), Keypair.random(), Keypair.random()];
await Promise.all([thief, guard].map((k) => server.fundAddress(k.publicKey())));

const store = new SqliteStore(":memory:");
store.setLastLedger((await server.getLatestLedger()).sequence);
const chain = new RpcChain(tower.qs, tower.payer, d.factory, v2.factory);
const vaults = new RpcVaults(tower.qs, tower.payer, [token], (id) => chain.extendTtl(id));
const alerts: Alert[] = [];
const watchtower = new Watchtower(chain, store, [async (a) => void alerts.push(a)], { sentinel: new Sentinel(vaults, store, { lumens: token }), trustedCanaries: [d.canary_ed25519, d.canary_p256] });

const [pq, cold] = [PqKey.random(), PqKey.random()];
const base: RescueInit = {
  pq: cold.ref,
  canaries: [d.canary_ed25519, d.canary_p256],
  budgets: [{ token, per_day: 100n * XLM }],
  guardians: { commitments: [guardianCommitment({ guardian: guard.publicKey(), salt: seed() })], threshold: 1, delay_days: 2 },
  helpers: [],
  code: { tag: "Pinned" },
  release_policy: ANY_RELEASE,
  hybrid_days: 1,
  day_secs: 120n,
};
const hotInit = { ...base, classical: ed.rawPublicKey(), pq: pq.ref, helpers: [{ who: vaults.helper, can: CAN.freeze }] };
const { hot, hash } = await new RescueFactory(qs, v2.factory).deployPair(seed(), { init: hotInit, pq }, { init: base, pq: cold });
say("an account whose owner lets this Sentinel freeze it", hash);
await qs.transfer(token, payer.publicKey(), hot.id, 1_000n * XLM, payer);

await watchtower.tick();
assert(store.vaults().includes(hot.id), "the watchtower didn't find the account");
assert(!alerts.some((a) => a.account === hot.id && a.severity === "critical"), "an alarm without a reason");
say("the watchtower found it by itself and has nothing to report");

const stolen = rescueKey.classical(ed);
const theft = await hot.queueTransfer(token, thief.publicKey(), 900n * XLM, stolen);
say("the thief queues 900 of 1,000 XLM", theft.hash);
await watchtower.tick();
const did = alerts.find((a) => a.account === hot.id && a.text.startsWith("Sentinel: froze"));
assert(did, "the Sentinel didn't freeze the account");
say(`alert: ${did.text}`);

const more = await hot.sign(token, "transfer", transferArgs(hot.id, thief.publicKey(), 50n * XLM), stolen);
const refused = await landRefusal(server, PASSPHRASE, payer, more, { names: hot.names, touches: [hot.id, token, d.canary_ed25519, d.canary_p256], keys: rescueKeys(hot.id) });
assert.equal(refused.error, "Frozen");
say("the thief can't even take what would normally go at once: Frozen", refused.hash);

const before = alerts.length;
await watchtower.tick();
assert.equal(alerts.slice(before).filter((a) => a.text.startsWith("Sentinel: froze")).length, 0, "it acted twice");
say("a second look changes nothing and repeats nothing");
say("the owner wakes up and calls the theft off", (await hot.cancel(theft.id, rescueKey.owner(pq))).hash);
