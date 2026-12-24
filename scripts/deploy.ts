/** Deploys every shared contract to testnet, and writes deployments.json. */
import { readFileSync } from "node:fs";
import { Asset, Operation, scValToNative, type xdr } from "@stellar/stellar-sdk";
import { NUMS_MESSAGE, P256_MESSAGE, type TxResult, createContract, numsPoint, p256Point, specs, toHex, utf8 } from "../packages/sdk/src/index.ts";
import { PASSPHRASE, WASM, type Wasm, XLM, explorer, freshClient, saveDeployments } from "./lib.ts";

const { qs, payer } = await freshClient();
const native = Asset.native().contractId(PASSPHRASE);

const report = (what: string, r: TxResult) => {
  console.log(`${what.padEnd(28)} ${explorer(r.hash)}`);
  return r;
};
const wasm = {} as Record<Wasm, Uint8Array>;
for (const [name, path] of Object.entries(WASM) as [Wasm, string][]) {
  const { body } = Operation.uploadContractWasm({ wasm: readFileSync(new URL(`../${path}`, import.meta.url)) });
  if (body.type !== "invokeHostFunction") throw new Error("unreachable");
  const r = report(`upload ${name}`, await qs.submitter.submit({ func: body.invokeHostFunctionOp.hostFunction, auth: [] }));
  wasm[name] = new Uint8Array(scValToNative(r.value!));
}
const create = async (what: Wasm, args: xdr.ScVal[] = []): Promise<string> =>
  scValToNative(report(`create ${what}`, await createContract(qs, wasm[what], args)).value!);
const canary = async (curve: string, target: Uint8Array, message: string): Promise<string> => {
  const args = { target_pk: target, label: `QuantaSwitch canary v1 (${curve})`, nums_msg: utf8(message), bounty_token: native };
  const id = await create("canary", specs.canary.funcArgsToScVals("__constructor", args));
  report(`fund the ${curve} canary`, await qs.canary(id).fund(payer.publicKey(), 4_000n * XLM, payer));
  return id;
};

saveDeployments({
  network: "testnet",
  deployed_at: new Date().toISOString(),
  factory: await create("factory", specs.factory.funcArgsToScVals("__constructor", { account_wasm: wasm.account })),
  canary_ed25519: await canary("Ed25519", numsPoint(), NUMS_MESSAGE),
  canary_p256: await canary("P-256", p256Point(), P256_MESSAGE),
  native_token: native,
  mldsa_verifier: await create("mldsa_verifier"),
  canary_policy: await create("canary_policy"),
  oz_ed25519_verifier: await create("oz_ed25519_verifier"),
  wasm: Object.fromEntries(Object.entries(wasm).map(([k, v]) => [k, toHex(v)])) as Record<Wasm, string>,
});
console.log("\nWrote deployments.json.");
