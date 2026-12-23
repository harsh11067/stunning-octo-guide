/**
 * Checks this repository's claims against testnet, trusting nothing in it:
 * the canary key, the deployed code, and the outcome of every proof.json row.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { QuantaSwitch, executableOf, toHex } from "../packages/sdk/src/index.ts";
import { PASSPHRASE, RPC_URL, loadDeployments, server } from "./lib.ts";
import { NUMS_MESSAGE, numsPoint } from "./nums.ts";

const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";
let failures = 0;
const check = (what: string, ok: boolean) => {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) failures++;
};

const d = loadDeployments();
const qs = QuantaSwitch.withFeeAccount(RPC_URL, PASSPHRASE, Keypair.random());
const canary = qs.canary(d.canary_ed25519);
const [info, tripped, canaryCode, factoryCode] = await Promise.all([
  canary.view<{ target_pk: Uint8Array; nums_msg: Uint8Array }>("info"),
  canary.view<boolean>("is_tripped"),
  executableOf(server, d.canary_ed25519),
  executableOf(server, d.factory),
]);
check("the canary's key is the RFC 9380 point of the published message", toHex(info.target_pk) === toHex(numsPoint()));
check("the message stored on chain is the published one", new TextDecoder().decode(info.nums_msg) === NUMS_MESSAGE);
check("the canary is alive", !tripped);
check("the canary and factory run the code in deployments.json", canaryCode === d.wasm.canary && factoryCode === d.wasm.factory);

for (const [name, file] of [["account", "quanta_account"], ["canary", "quantum_canary"], ["factory", "quanta_factory"]] as const) {
  const path = new URL(`../target/wasm/${file}.wasm`, import.meta.url);
  if (!existsSync(path)) {
    console.log(`- ${name}: no local build to compare (npm run contracts:build)`);
    continue;
  }
  check(`the local build of ${name} is the deployed code`, createHash("sha256").update(readFileSync(path)).digest("hex") === d.wasm[name]);
}

interface Row {
  id: string;
  name: string;
  expect: "ok" | "fail";
  tx: string;
}
const { rows } = JSON.parse(readFileSync(new URL("../proof.json", import.meta.url), "utf8")) as { rows: Row[] };
const outcome = async (r: Row): Promise<string> => {
  const res = await fetch(`${HORIZON}/transactions/${r.tx}`, { signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) return "not found (testnet resets now and then: run npm run demo)";
  if (!res.ok) return `Horizon answered ${res.status}`;
  return ((await res.json()) as { successful: boolean }).successful ? "ok" : "fail";
};
for (let i = 0; i < rows.length; i += 5) {
  const batch = rows.slice(i, i + 5);
  const got = await Promise.all(batch.map(outcome));
  batch.forEach((r, j) => check(`row ${r.id} ${r.expect === "ok" ? "succeeded" : "failed"} on chain: ${r.name}${got[j] === r.expect ? "" : ` → ${got[j]}`}`, got[j] === r.expect));
}
console.log(failures === 0 ? "\nEverything checks out." : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
