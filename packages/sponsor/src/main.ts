import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { FeeAccount, executableOf } from "@quantaswitch/sdk";
import { Keypair, Networks, rpc } from "@stellar/stellar-sdk";
import { Policy, sponsorApp } from "./index.ts";

const env = process.env;
const deployments = JSON.parse(readFileSync(new URL("../../../deployments.json", import.meta.url), "utf8"));
const server = new rpc.Server(env.RPC_URL ?? "https://soroban-testnet.stellar.org");
const passphrase = Networks.TESTNET;

let key: Keypair;
if (env.SPONSOR_SECRET) key = Keypair.fromSecret(env.SPONSOR_SECRET);
else {
  key = Keypair.random();
  await server.fundAddress(key.publicKey());
  console.log("SPONSOR_SECRET is not set: using a throwaway Friendbot account");
}

const known = new Map<string, boolean>();
async function isAccount(id: string): Promise<boolean> {
  const cached = known.get(id);
  if (cached !== undefined) return cached;
  const wasm = await executableOf(server, id);
  const yes = wasm === deployments.wasm.account;
  // The account contract can't be upgraded, so once deployed the answer is final.
  if (wasm !== undefined) known.set(id, yes);
  return yes;
}

const maxFee = BigInt(env.MAX_FEE ?? 20_000_000);
const app = sponsorApp({
  passphrase,
  submitter: new FeeAccount(server, passphrase, key, { strict: true, maxFee }),
  policy: new Policy({
    allow: [deployments.factory, deployments.canary_ed25519, deployments.canary_p256, deployments.native_token, ...(env.ALLOW_CONTRACTS?.split(",") ?? [])],
    isAccount,
    dailyBudget: BigInt(env.DAILY_BUDGET ?? 200_000_000),
    maxFee,
    requestsPerMinute: Number(env.REQUESTS_PER_MINUTE ?? 30),
  }),
  // Only trust the header behind a proxy that sets it; clients can forge it.
  clientIp: (headers, bindings) =>
    (env.TRUST_PROXY === "1" ? headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined) ??
    (bindings as { incoming?: { socket?: { remoteAddress?: string } } }).incoming?.socket?.remoteAddress ??
    "unknown",
});
serve({ fetch: app.fetch, port: Number(env.PORT ?? 8787) }, (i) =>
  console.log(`sponsor ${key.publicKey()} listening on http://localhost:${i.port}`),
);
