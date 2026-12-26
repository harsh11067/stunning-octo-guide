/**
 * The first watchtower is dead. An ordinary account is asleep, and a canary
 * trips. This starts the backup exactly as GitHub does on its schedule, in a
 * process of its own that knows nothing and was told nothing, and checks that
 * the money reaches the owner's haven. On testnet, about a minute.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Address, scValToNative } from "@stellar/stellar-sdk";
import { ANY_RELEASE, Lifeboat, PqKey, RescueFactory, demoKey, deploySimulationCanary } from "../packages/sdk/src/index.ts";
import { XLM, explorer, freshClient, loadDeployments, loadV2 } from "./lib.ts";

const d = loadDeployments();
const v2 = loadV2();
const token = d.native_token;
const say = (what: string, tx?: string) => console.log(`✔ ${what}${tx ? `\n  ${explorer(tx)}` : ""}`);

const [owner, world] = await Promise.all([freshClient(), freshClient()]);
const me = owner.payer.publicKey();
const holds = async (id: string) => scValToNative(await world.qs.read(token, "balance", [Address.fromString(id).toScVal()])) as bigint;

const pq = PqKey.random();
const guardians = { commitments: [], threshold: 0, delay_days: 0 };
const init = { pq: pq.ref, canaries: [], budgets: [{ token, per_day: 100n * XLM }], guardians, helpers: [], code: { tag: "Pinned" as const }, release_policy: ANY_RELEASE, hybrid_days: 1, day_secs: 86_400n };
const { account: haven } = await new RescueFactory(world.qs, v2.factory).deploy(crypto.getRandomValues(new Uint8Array(32)), init, pq);
const { canary } = await deploySimulationCanary(world.qs, d.wasm.canary, token);
const plan = { haven: haven.id, canaries: [d.canary_ed25519, d.canary_p256, canary.id], crew: [], crew_needed: 0, reward_bps: 10 };
say("an ordinary account boards the Lifeboat and goes to sleep", (await new Lifeboat(owner.qs, v2.lifeboat, token).board(me, plan)).hash);

const finder = world.payer.publicKey();
say("SIMULATION: its canary trips. No watchtower is running", (await canary.trip(finder, demoKey().sign(await canary.messageFor(finder)))).hash);

console.log("  starting the backup watchtower once …");
const { WATCHTOWER_SECRET: _, TELEGRAM_BOT_TOKEN: _t, ALERT_WEBHOOK: _w, ...env } = process.env;
const log = execFileSync("npx", ["tsx", "packages/watchtower/src/main.ts", "--once"], { env: { ...env, WATCHTOWER_DB: ":memory:" }, encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "inherit"] });
const line = log.split("\n").find((l) => l.includes("Lifeboat: the money of") && l.includes(me));
assert(line, `the backup didn't save ${me}:\n${log.slice(-3_000)}`);
say(line.trim());
const saved = await holds(haven.id);
assert(saved > 9_900n * XLM, `the haven holds only ${saved}`);
say(`the haven holds ${Number(saved) / 1e7} XLM. The owner has signed nothing since boarding`);
