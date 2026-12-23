import { readFileSync } from "node:fs";
import { serve } from "@hono/node-server";
import { QuantaSwitch } from "@quantaswitch/sdk";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { Horizon, radarApp } from "./index.ts";

const env = process.env;
const deployments = JSON.parse(readFileSync(new URL("../../../deployments.json", import.meta.url), "utf8"));
// The radar only reads. Simulations need a source address, but never a signature.
const qs = QuantaSwitch.withFeeAccount(env.RPC_URL ?? "https://soroban-testnet.stellar.org", Networks.TESTNET, Keypair.random());
const app = radarApp({
  horizon: new Horizon(env.HORIZON_URL ?? "https://horizon-testnet.stellar.org"),
  qs,
  accountWasm: deployments.wasm.account,
});
serve({ fetch: app.fetch, port: Number(env.PORT ?? 8788) }, (i) => console.log(`radar listening on http://localhost:${i.port}`));
