import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Keypair, Networks, rpc } from "@stellar/stellar-sdk";
import { QuantaSwitch } from "../packages/sdk/src/index.ts";

export const RPC_URL = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const XLM = 10_000_000n;
export const server = new rpc.Server(RPC_URL);

const DEPLOYMENTS = new URL("../deployments.json", import.meta.url);

/** Where the code of each deployed contract is built. */
export const WASM = {
  account: "target/wasm/quanta_account.wasm",
  canary: "target/wasm/quantum_canary.wasm",
  factory: "target/wasm/quanta_factory.wasm",
  mldsa_verifier: "target/wasm/mldsa_verifier.wasm",
  canary_policy: "target/wasm/canary_policy.wasm",
  oz_account: "contracts/tests/fixtures/oz_account.wasm",
  oz_ed25519_verifier: "contracts/tests/fixtures/oz_ed25519_verifier.wasm",
} as const;
export type Wasm = keyof typeof WASM;

/** The v2 contracts. They are deployed and checked apart from v1. */
export const WASM_V2 = {
  account: "target/wasm/quanta_account_v2.wasm",
  factory: "target/wasm/quanta_factory_v2.wasm",
  registry: "target/wasm/release_registry.wasm",
  incidents: "target/wasm/incident_registry.wasm",
  lifeboat: "target/wasm/lifeboat.wasm",
  /** What every account ran before version 3. The demo updates one of these. */
  account_2_0: "contracts/tests/fixtures/quanta_account_2_0_0.wasm",
  drill_evil: "target/wasm/drill/quanta_account_v2_evil.wasm",
  /** A market that cheats when it is told to, for the Replay Lab. */
  drill_market: "target/wasm/drill_market.wasm",
} as const;
export type WasmV2 = keyof typeof WASM_V2;
export interface DeploymentsV2 {
  deployed_at: string;
  factory: string;
  incidents: string;
  lifeboat: string;
  wasm: Record<WasmV2, string>;
}

export interface Deployments {
  network: "testnet";
  deployed_at: string;
  factory: string;
  canary_ed25519: string;
  canary_p256: string;
  native_token: string;
  /** Adapters for OpenZeppelin accounts. */
  mldsa_verifier: string;
  canary_policy: string;
  /** OpenZeppelin's own Ed25519 verifier, unchanged. */
  oz_ed25519_verifier: string;
  /** SHA-256 of each contract's code. */
  wasm: Record<Wasm, string>;
  v2?: DeploymentsV2;
}

export function loadDeployments(): Deployments {
  if (!existsSync(DEPLOYMENTS)) throw new Error("deployments.json is missing: run `npm run deploy:testnet`");
  return JSON.parse(readFileSync(DEPLOYMENTS, "utf8"));
}
export const saveDeployments = (d: Deployments) =>
  writeFileSync(DEPLOYMENTS, `${JSON.stringify(d, null, 2)}\n`);

export function loadV2(): DeploymentsV2 {
  const { v2 } = loadDeployments();
  if (!v2) throw new Error("deployments.json has no v2 section: run `npm run deploy:v2`");
  return v2;
}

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
