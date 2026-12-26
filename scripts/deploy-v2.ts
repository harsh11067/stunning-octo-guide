/**
 * Uploads the v2 contracts and creates the three that everyone shares: the
 * factory, the incident registry and the lifeboat. Adds a `v2` section to deployments.json
 * and leaves v1 alone. The demo creates a release registry of its own.
 *
 * With `--code` it only uploads what has changed, and keeps the three.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Operation, scValToNative } from "@stellar/stellar-sdk";
import { type TxResult, createContract, fromHex, specs, toHex } from "../packages/sdk/src/index.ts";
import { WASM_V2, type WasmV2, explorer, freshClient, loadDeployments, loadV2, saveDeployments } from "./lib.ts";

const old = process.argv.includes("--code") ? loadV2() : undefined;
const { qs } = await freshClient();
const report = (what: string, r: TxResult) => {
  console.log(`${what.padEnd(28)} ${explorer(r.hash)}`);
  return r;
};
const wasm = {} as Record<WasmV2, Uint8Array>;
for (const [name, path] of Object.entries(WASM_V2) as [WasmV2, string][]) {
  const code = readFileSync(new URL(`../${path}`, import.meta.url));
  const hash = createHash("sha256").update(code).digest("hex");
  if (old?.wasm[name] === hash) {
    wasm[name] = fromHex(hash);
    continue;
  }
  if (old && ["factory", "account", "incidents", "lifeboat"].includes(name)) throw new Error(`${name} has changed: deploy without --code`);
  const { body } = Operation.uploadContractWasm({ wasm: code });
  if (body.type !== "invokeHostFunction") throw new Error("unreachable");
  const r = report(`upload ${name}`, await qs.submitter.submit({ func: body.invokeHostFunctionOp.hostFunction, auth: [] }));
  wasm[name] = new Uint8Array(scValToNative(r.value!));
  if (toHex(wasm[name]) !== hash) throw new Error(`${name}: the network stored other code`);
}
const hashes = Object.fromEntries(Object.entries(wasm).map(([k, v]) => [k, toHex(v)])) as Record<WasmV2, string>;
if (old) {
  saveDeployments({ ...loadDeployments(), v2: { ...old, wasm: hashes } });
  console.log("\nUpdated the code hashes in deployments.json.");
  process.exit();
}
const factory = await createContract(qs, wasm.factory, specs.rescueFactory.funcArgsToScVals("__constructor", { account_wasm: wasm.account }));
const incidents = await createContract(qs, wasm.incidents, []);
const lifeboat = await createContract(qs, wasm.lifeboat, []);
saveDeployments({
  ...loadDeployments(),
  v2: {
    deployed_at: new Date().toISOString(),
    factory: scValToNative(report("create factory", factory).value!),
    incidents: scValToNative(report("create incident registry", incidents).value!),
    lifeboat: scValToNative(report("create lifeboat", lifeboat).value!),
    wasm: hashes,
  },
});
console.log("\nAdded v2 to deployments.json.");
