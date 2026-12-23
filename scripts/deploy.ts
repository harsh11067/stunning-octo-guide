/** Deploys the canary and the factory to testnet, and writes deployments.json. */
import { readFileSync } from "node:fs";
import { Address, Asset, Operation, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { type TxResult, specs, toHex, utf8 } from "../packages/sdk/src/index.ts";
import { PASSPHRASE, XLM, explorer, freshClient, saveDeployments } from "./lib.ts";
import { NUMS_MESSAGE, numsPoint } from "./nums.ts";

const { qs, payer } = await freshClient();
const native = Asset.native().contractId(PASSPHRASE);

const run = async (what: string, op: xdr.Operation): Promise<TxResult> => {
  const body = op.body;
  if (body.type !== "invokeHostFunction") throw new Error("not a contract operation");
  const r = await qs.submitter.submit({ func: body.invokeHostFunctionOp.hostFunction, auth: [] });
  console.log(`${what.padEnd(16)} ${explorer(r.hash)}`);
  return r;
};
const upload = async (name: string): Promise<Uint8Array> => {
  const wasm = readFileSync(new URL(`../target/wasm/${name}.wasm`, import.meta.url));
  const r = await run(`upload ${name.split("_")[1]}`, Operation.uploadContractWasm({ wasm }));
  return new Uint8Array(scValToNative(r.value!));
};
const create = async (name: string, wasmHash: Uint8Array, constructorArgs: xdr.ScVal[]): Promise<string> => {
  const address = Address.fromString(payer.publicKey());
  const r = await run(`create ${name}`, Operation.createCustomContract({ address, wasmHash, constructorArgs }));
  return scValToNative(r.value!);
};

const account = await upload("quanta_account");
const canary = await upload("quantum_canary");
const factory = await upload("quanta_factory");

const target = numsPoint();
const canaryId = await create(
  "canary",
  canary,
  specs.canary.funcArgsToScVals("__constructor", {
    target_pk: target,
    label: "QuantaSwitch canary v1 (Ed25519)",
    nums_msg: utf8(NUMS_MESSAGE),
    bounty_token: native,
  }),
);
const factoryId = await create("factory", factory, specs.factory.funcArgsToScVals("__constructor", { account_wasm: account }));
const funded = await qs.canary(canaryId).fund(payer.publicKey(), 5_000n * XLM, payer);
console.log(`${"fund canary".padEnd(16)} ${explorer(funded.hash)}`);

saveDeployments({
  network: "testnet",
  deployed_at: new Date().toISOString(),
  factory: factoryId,
  canary_ed25519: canaryId,
  native_token: native,
  canary_target_pk: toHex(target),
  canary_nums_message: NUMS_MESSAGE,
  wasm: { account: toHex(account), canary: toHex(canary), factory: toHex(factory) },
});
console.log(`factory  ${factoryId}\ncanary   ${canaryId}`);
