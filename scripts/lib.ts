import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Contract, Keypair, Networks, SorobanDataBuilder, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import {
  type AuthorizedCall,
  QuantaSwitch,
  buildTx,
  parseError,
  sendAndWait,
  toHex,
  txFailure,
} from "../packages/sdk/src/index.ts";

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

/** Ledger keys for a contract's instance and code. */
async function contractKeys(id: string): Promise<xdr.LedgerKey[]> {
  const instance = new Contract(id).getFootprint();
  const { entries } = await server.getLedgerEntries(instance);
  const data = entries[0]?.val;
  if (data?.type !== "contractData" || data.contractData.val.type !== "scvContractInstance") return [instance];
  const exe = data.contractData.val.instance.executable;
  if (exe.type !== "contractExecutableWasm") return [instance];
  return [instance, xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: exe.wasmHash }))];
}

/**
 * Lands a call that must fail. A normal client stops at simulation, so this
 * sends it anyway, with enough resources that the *contract* rejects it and not
 * the resource meter. Throws if the call would succeed or fails differently.
 */
export async function landFailure(
  payer: Keypair,
  call: AuthorizedCall,
  expected: string,
  names: Map<number, string>,
  touches: string[],
  extraKeys: xdr.LedgerKey[] = [],
): Promise<{ hash: string; error: string }> {
  const source = await server.getAccount(payer.publicKey());
  const raw = buildTx(source, PASSPHRASE, call);
  const sim = await server.simulateTransaction(raw, undefined, call.auth.length ? "enforce" : undefined);
  if (!rpc.Api.isSimulationError(sim)) throw new Error(`expected ${expected}, but the call succeeds`);
  const simulated = parseError(sim.error, sim.events, names);
  if (simulated.code !== expected) throw new Error(`expected ${expected}, got ${simulated.code}: ${simulated.detail}`);

  const base = call.recorded ? new SorobanDataBuilder(call.recorded.toXdr("base64")) : new SorobanDataBuilder();
  const readWrite = base.getReadWrite();
  const seen = new Set([...readWrite, ...base.getReadOnly()].map((k) => k.toXdr("base64")));
  const extra = [...(await Promise.all(touches.map(contractKeys))).flat(), ...extraKeys].filter((k) => {
    const id = k.toXdr("base64");
    return !seen.has(id) && seen.add(id);
  });
  const data = base
    .setReadOnly([...base.getReadOnly(), ...extra])
    .setResources(60_000_000, 150_000, 50_000)
    .setResourceFee(20_000_000n)
    .build();
  const tx = TransactionBuilder.cloneFrom(raw, { fee: "20001000", networkPassphrase: PASSPHRASE })
    .setSorobanData(data)
    .build();
  tx.sign(payer);
  const res = await sendAndWait(server, tx);
  const hash = toHex(tx.hash());
  if (res.status !== "FAILED") throw new Error(`${hash}: expected ${expected}, but it succeeded on chain`);
  const landed = txFailure(res, tx, names);
  if (landed.code !== expected) throw new Error(`${hash}: expected ${expected} on chain, got ${landed.code}: ${landed.detail}`);
  return { hash, error: expected };
}
