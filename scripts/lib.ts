import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair, Networks, rpc } from "@stellar/stellar-sdk";
import { QuantaSwitch } from "../packages/sdk/src/index.ts";

export const RPC_URL = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const XLM = 10_000_000n;
export const server = new rpc.Server(RPC_URL);

const DEPLOYMENTS = new URL("../deployments.json", import.meta.url);

export interface Deployments {
  network: "testnet";
  deployed_at: string;
  factory: string;
  canary_ed25519: string;
  native_token: string;
  canary_target_pk: string;
  canary_nums_message: string;
  wasm: { account: string; canary: string; factory: string };
}

export function loadDeployments(): Deployments {
  if (!existsSync(DEPLOYMENTS)) throw new Error("deployments.json is missing: run `npm run deploy:testnet`");
  return JSON.parse(readFileSync(DEPLOYMENTS, "utf8"));
}
export const saveDeployments = (d: Deployments) =>
  writeFileSync(DEPLOYMENTS, `${JSON.stringify(d, null, 2)}\n`);

/** A client paid for by a fresh Friendbot-funded key. No secrets needed. */
export async function freshClient(): Promise<{ qs: QuantaSwitch; payer: Keypair }> {
  const payer = Keypair.random();
  for (let attempt = 1; ; attempt++) {
    try {
      await server.fundAddress(payer.publicKey());
      break;
    } catch (e) {
      if (attempt === 5) throw e;
      await new Promise((r) => setTimeout(r, 2_000 * attempt));
    }
  }
  return { qs: QuantaSwitch.withFeeAccount(RPC_URL, PASSPHRASE, payer), payer };
}

export async function waitForLedger(seq: number): Promise<void> {
  while ((await server.getLatestLedger()).sequence < seq) await new Promise((r) => setTimeout(r, 2_000));
}

export const explorer = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
