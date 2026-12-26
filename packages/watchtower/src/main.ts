import { readFileSync } from "node:fs";
import { FeeAccount, QuantaSwitch, fromHex, recoveryKey, rescueKeys } from "@quantaswitch/sdk";
import { Contract, Keypair, Networks } from "@stellar/stellar-sdk";
import { RpcChain } from "./chain.ts";
import { type AlertSink, Lookout, RpcBoats, Sentinel, Watchtower } from "./index.ts";
import { Operators } from "./operators.ts";
import { consoleSink, telegram, webhook } from "./sinks.ts";
import { SqliteStore } from "./store.ts";
import { RpcVaults } from "./vaults.ts";

const env = process.env;
const deployments = JSON.parse(readFileSync(new URL("../../../deployments.json", import.meta.url), "utf8"));
const payer = env.WATCHTOWER_SECRET ? Keypair.fromSecret(env.WATCHTOWER_SECRET) : Keypair.random();
const operators = new Operators((env.RPC_URL ?? "https://soroban-testnet.stellar.org,https://soroban-rpc.testnet.stellar.gateway.fm").split(",").map((u) => u.trim()));
const { server } = operators;
const qs = new QuantaSwitch({ server, passphrase: Networks.TESTNET, submitter: new FeeAccount(server, Networks.TESTNET, payer) });
if (!env.WATCHTOWER_SECRET) {
  await qs.server.fundAddress(payer.publicKey());
  console.log("WATCHTOWER_SECRET is not set: using a throwaway Friendbot account");
}

const sinks: AlertSink[] = [consoleSink];
if (env.ALERT_WEBHOOK) sinks.push(webhook(env.ALERT_WEBHOOK));
if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) sinks.push(telegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID));

const store = new SqliteStore(env.WATCHTOWER_DB ?? "watchtower.sqlite");
for (const id of env.WATCH_ACCOUNTS?.split(",") ?? []) store.addAccount(id.trim());
for (const id of env.WATCH_VAULTS?.split(",") ?? []) store.addVault(id.trim());
for (const id of env.WATCH_BOATS?.split(",") ?? []) store.addBoat(id.trim());
const chain = new RpcChain(qs, payer, deployments.factory, deployments.v2?.factory, deployments.v2?.lifeboat);
const vaults = new RpcVaults(qs, payer, [deployments.native_token], (id) => chain.extendTtl(id));
console.log(`Owners who name ${vaults.helper} as a helper let this Sentinel freeze or rescue their account`);
/** `C…:secret`, comma separated. A secret can only open its own trap. */
const traps: Record<string, Uint8Array[]> = {};
for (const pair of env.TRIPWIRES?.split(",") ?? []) {
  const [account, secret] = pair.trim().split(":");
  if (!account || !secret || !/^[0-9a-f]{64}$/.test(secret)) throw new Error("TRIPWIRES must be account:secret pairs. A secret has 64 hexadecimal characters");
  (traps[account] ??= []).push(fromHex(secret));
  store.addVault(account);
}
const boats = deployments.v2?.lifeboat && new RpcBoats(qs, deployments.v2.lifeboat, deployments.native_token, payer.publicKey());
const tower = new Watchtower(chain, store, sinks, {
  sentinel: new Sentinel(vaults, store, { lumens: deployments.native_token, traps }),
  lookout: boats && new Lookout(boats, store),
  trustedCanaries: [deployments.canary_ed25519, deployments.canary_p256],
});

const once = process.argv.includes("--once");
do {
  try {
    for (const problem of await operators.pick()) console.warn(problem);
    await tower.tick();
    const keys = [...store.accounts().flatMap((id) => [new Contract(id).getFootprint(), recoveryKey(id)]), ...store.vaults().flatMap((id) => [new Contract(id).getFootprint(), ...rescueKeys(id)])];
    for (const text of await operators.compare(keys)) store.queueAlert({ key: `operators:${text}`, severity: "critical", text: `${text}. One of them is wrong or lying. Check your accounts with a third.` });
    console.log(`${new Date().toISOString()} ledger ${store.lastLedger()}, watching ${store.accounts().length + store.vaults().length} accounts and ${store.boats().length} lifeboats`);
  } catch (e) {
    console.error("tick failed, retrying:", e);
    if (once) process.exitCode = 1;
  }
  if (!once) await new Promise((r) => setTimeout(r, Number(env.INTERVAL_MS ?? 10_000)));
} while (!once);
