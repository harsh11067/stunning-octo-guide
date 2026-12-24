/**
 * Checks this repository's claims against testnet, trusting nothing in it:
 * the canary keys, the deployed code, and the outcome of every proof.json row.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { NUMS_MESSAGE, P256_MESSAGE, QuantaSwitch, executableOf, numsPoint, p256Point, toHex } from "../packages/sdk/src/index.ts";
import { PASSPHRASE, RPC_URL, WASM, type Wasm, loadDeployments, server } from "./lib.ts";

const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";
let failures = 0;
const check = (what: string, ok: boolean) => {
  console.log(`${ok ? "✔" : "✘"} ${what}`);
  if (!ok) failures++;
};

const d = loadDeployments();
const qs = QuantaSwitch.withFeeAccount(RPC_URL, PASSPHRASE, Keypair.random());
for (const [curve, id, message, point] of [
  ["Ed25519", d.canary_ed25519, NUMS_MESSAGE, numsPoint()],
  ["P-256", d.canary_p256, P256_MESSAGE, p256Point()],
] as const) {
  const canary = qs.canary(id);
  const [info, tripped] = await Promise.all([
    canary.view<{ target_pk: Uint8Array; nums_msg: Uint8Array }>("info"),
    canary.view<boolean>("is_tripped"),
  ]);
  check(`${curve} canary: its key is the RFC 9380 point of the published message`, toHex(info.target_pk) === toHex(point));
  check(`${curve} canary: the message stored on chain is the published one`, new TextDecoder().decode(info.nums_msg) === message);
  check(`${curve} canary: alive`, !tripped);
}
const running: [string, string, Wasm][] = [
  ["factory", d.factory, "factory"],
  ["Ed25519 canary", d.canary_ed25519, "canary"],
  ["P-256 canary", d.canary_p256, "canary"],
  ["ML-DSA verifier", d.mldsa_verifier, "mldsa_verifier"],
  ["canary policy", d.canary_policy, "canary_policy"],
  ["OpenZeppelin Ed25519 verifier", d.oz_ed25519_verifier, "oz_ed25519_verifier"],
];
const code = await Promise.all(running.map(([, id]) => executableOf(server, id)));
running.forEach(([name, , wasm], i) => check(`the ${name} runs the code in deployments.json`, code[i] === d.wasm[wasm]));

for (const [name, file] of Object.entries(WASM) as [Wasm, string][]) {
  const path = new URL(`../${file}`, import.meta.url);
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
