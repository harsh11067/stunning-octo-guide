/**
 * Tools to rehearse Q-Day and to attack an account for real. Nothing in the
 * product depends on this file: it exists so that claims can be checked.
 */
import { p256 } from "@noble/curves/nist.js";
import {
  Address,
  Contract,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  hash,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { fromHex, toHex, utf8 } from "./bytes.ts";
import { type AuthorizedCall, type QuantaSwitch, type QuantumCanary, type TxResult, buildTx, sendAndWait, specs, txFailure } from "./client.ts";
import { ACCOUNT_ERRORS, type ErrorNames, parseError } from "./errors.ts";
import { executableTagKey } from "./state.ts";

/** Creates a contract from code that is already on chain. Returns its address. */
export function createContract(qs: QuantaSwitch, wasmHash: Uint8Array, constructorArgs: xdr.ScVal[]): Promise<TxResult> {
  const address = Address.fromString(qs.submitter.address);
  const { body } = Operation.createCustomContract({ address, wasmHash, constructorArgs });
  if (body.type !== "invokeHostFunction") throw new Error("unreachable");
  return qs.submitter.submit({ func: body.invokeHostFunctionOp.hostFunction, auth: [] });
}

/** The simulation canary's key is sha256 of this string. Anyone can trip it. */
export const DEMO_STRING = "QUANTASWITCH DEMO — THIS KEY IS PUBLIC";
export const demoKey = (): Keypair => Keypair.fromRawEd25519Seed(hash(utf8(DEMO_STRING)));

/** The same public secret, used on the P-256 curve. */
export const demoP256 = {
  publicKey: (): Uint8Array => p256.getPublicKey(hash(utf8(DEMO_STRING)), false),
  /** ECDSA over SHA-256 with a low S, which is what the canary accepts. */
  sign: (msg: Uint8Array): Uint8Array => p256.sign(msg, hash(utf8(DEMO_STRING)), { lowS: true }),
};

/** Deploys a canary that is labelled SIMULATION and whose key is public. */
export async function deploySimulationCanary(
  qs: QuantaSwitch,
  wasmHash: string,
  bountyToken: string,
  target: Uint8Array = demoKey().rawPublicKey(),
): Promise<{ canary: QuantumCanary; tx: TxResult }> {
  const tx = await createContract(
    qs,
    fromHex(wasmHash),
    specs.canary.funcArgsToScVals("__constructor", { target_pk: target, label: "SIMULATION", nums_msg: utf8(DEMO_STRING), bounty_token: bountyToken }),
  );
  return { canary: qs.canary(scValToNative(tx.value!)), tx };
}

/** Ledger keys for a contract's instance and code. */
async function contractKeys(server: rpc.Server, id: string): Promise<xdr.LedgerKey[]> {
  const instance = new Contract(id).getFootprint();
  const { entries } = await server.getLedgerEntries(instance);
  const data = entries[0]?.val;
  if (data?.type !== "contractData" || data.contractData.val.type !== "scvContractInstance") return [instance];
  const exe = data.contractData.val.instance.executable;
  const code = (hash: xdr.Hash) => xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash }));
  if (exe.type === "contractExecutableWasm") return [instance, code(exe.wasmHash)];
  if (exe.type !== "contractExecutableExternalRef") return [instance];
  const hash = new xdr.Hash(await server.getExternalRefWasmHash(exe.externalRef));
  return [instance, executableTagKey(exe.externalRef), code(hash)];
}

/** The call would succeed, so there is no refusal to land. */
export class NotRefused extends Error {
  constructor() {
    super("the contract accepts this call");
    this.name = "NotRefused";
  }
}

export interface RefusalOptions {
  /** Contracts `__check_auth` reads, which the recorded footprint lacks. */
  touches?: string[];
  keys?: xdr.LedgerKey[];
  /** Entries it writes before the refusal, such as a session's spending. */
  writes?: xdr.LedgerKey[];
  names?: ErrorNames;
  /** Stop before sending anything unless the refusal has this error code. */
  expect?: string;
}

/**
 * Lands a call that the contract refuses. A normal client stops at simulation,
 * so this sends it anyway, with enough resources that the *contract* rejects it
 * and not the resource meter. Throws `NotRefused` without sending if it would
 * succeed.
 */
export async function landRefusal(
  server: rpc.Server,
  passphrase: string,
  payer: Keypair,
  call: AuthorizedCall,
  { touches = [], keys = [], writes = [], names = call.names ?? ACCOUNT_ERRORS, expect }: RefusalOptions = {},
): Promise<{ hash: string; error: string }> {
  const raw = buildTx(await server.getAccount(payer.publicKey()), passphrase, call);
  const sim = await server.simulateTransaction(raw, undefined, call.auth.length ? "enforce" : undefined);
  if (!rpc.Api.isSimulationError(sim)) throw new NotRefused();
  const simulated = parseError(sim.error, sim.events, names);
  if (expect && simulated.code !== expect) throw new Error(`expected ${expect}, got ${simulated.code}: ${simulated.detail}`);

  const base = call.recorded ? new SorobanDataBuilder(call.recorded.toXdr("base64")) : new SorobanDataBuilder();
  const seen = new Set([...base.getReadWrite(), ...base.getReadOnly()].map((k) => k.toXdr("base64")));
  const unseen = (k: xdr.LedgerKey) => {
    const id = k.toXdr("base64");
    return !seen.has(id) && seen.add(id);
  };
  const written = writes.filter(unseen);
  const extra = [...(await Promise.all(touches.map((id) => contractKeys(server, id)))).flat(), ...keys].filter(unseen);
  const data = base
    .setReadWrite([...base.getReadWrite(), ...written])
    .setReadOnly([...base.getReadOnly(), ...extra])
    .setResources(60_000_000, 150_000, 50_000)
    .setResourceFee(20_000_000n)
    .build();
  const tx = TransactionBuilder.cloneFrom(raw, { fee: "20001000", networkPassphrase: passphrase }).setSorobanData(data).build();
  tx.sign(payer);
  const res = await sendAndWait(server, tx);
  const id = toHex(tx.hash());
  if (res.status !== "FAILED") throw new Error(`${id}: expected ${simulated.code}, but it succeeded on chain`);
  const landed = txFailure(res, tx, names);
  if (landed.code !== simulated.code) throw new Error(`${id}: expected ${simulated.code} on chain, got ${landed.code}: ${landed.detail}`);
  return { hash: id, error: landed.code };
}
