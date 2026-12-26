/**
 * Checks this repository's claims against testnet, trusting nothing in it:
 * the canary keys, the deployed code, and the outcome of every proof.json row.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
import { NUMS_MESSAGE, P256_MESSAGE, QuantaSwitch, ReleaseRegistry, executableOf, numsPoint, p256Point, toHex } from "../packages/sdk/src/index.ts";
import { PASSPHRASE, RPC_URL, WASM, WASM_V2, type Wasm, loadDeployments, loadV2, server } from "./lib.ts";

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

const v2 = loadV2();
interface Row {
  id: string;
  name: string;
  expect: "ok" | "fail" | "rejected";
  tx?: string;
}
interface Lane {
  account: string;
  steps: { what: string; result: "done" | "refused" | "said"; tx?: string }[];
}
interface Proof {
  rows: Row[];
  v2: { contracts: Record<string, string>; rows: Row[] };
  lab: { replays: Record<string, { baseline: Lane; shielded: Lane }> };
}
const proof = JSON.parse(readFileSync(new URL("../proof.json", import.meta.url), "utf8")) as Proof;
const live = proof.v2.contracts;
const running2 = [
  ["v2 factory", v2.factory, v2.wasm.factory],
  ["incident registry", v2.incidents, v2.wasm.incidents],
  ["lifeboat", v2.lifeboat, v2.wasm.lifeboat],
  ["vault in two-key mode", live.example_two_keys!, v2.wasm.account],
  ["example vault", live.example_vault!, v2.wasm.account],
  ["drill's release registry", live.release_registry_DRILL!, v2.wasm.registry],
  ["follower A, after the rollback,", live.follower_A!, v2.wasm.account],
  ["follower B, which refused the bad release,", live.follower_B_strict!, v2.wasm.account],
  ["pinned account C, which never left 2.0.0,", live.pinned_C!, v2.wasm.account_2_0],
] as const;
const code2 = await Promise.all(running2.map(([, id]) => executableOf(server, id)));
running2.forEach(([name, , wasm], i) => check(`the ${name} runs the code in deployments.json`, code2[i] === wasm));

const replays = Object.entries(proof.lab.replays);
const shields = await Promise.all(replays.map(([, r]) => executableOf(server, r.shielded.account)));
check(`the ${replays.length} accounts that the lab defended run the code in deployments.json`, replays.length === 12 && shields.every((s) => s === v2.wasm.account));

// The council committed to these files before the releases ran anywhere.
const sha256 = (path: string) => createHash("sha256").update(readFileSync(new URL(`../${path}`, import.meta.url))).digest("hex");
const registry = new ReleaseRegistry(qs, live.release_registry_DRILL!);
const releases = await Promise.all(Array.from({ length: await registry.count() }, (_, i) => registry.release(i + 1)));
for (const version of ["3.0.0", "3.1.0-drill"]) {
  const meta = releases.find((r) => r?.meta.version === version)?.meta;
  const same = meta !== undefined && toHex(meta.dar_report_hash) === sha256(`releases/${version}/dar.json`) && toHex(meta.spec_diff_hash) === sha256(`releases/${version}/interface.diff`);
  check(`release ${version}: the dossier in releases/ has the hashes on chain`, same);
}

const builds = [
  ...(Object.entries(WASM) as [Wasm, string][]).map(([name, file]) => [name, file, d.wasm[name]] as const),
  ...(Object.entries(WASM_V2) as [keyof typeof WASM_V2, string][]).map(([name, file]) => [`v2 ${name}`, file, v2.wasm[name]] as const),
];
for (const [name, file, deployed] of builds) {
  const path = new URL(`../${file}`, import.meta.url);
  if (!existsSync(path)) {
    console.log(`- ${name}: no local build to compare (npm run contracts:build)`);
    continue;
  }
  check(`the local build of ${name} is the deployed code`, createHash("sha256").update(readFileSync(path)).digest("hex") === deployed);
}

// A `rejected` row never entered a ledger, so there is nothing to look up.
type Sent = Row & { tx: string };
const lab = replays.flatMap(([id, r]) =>
  (["baseline", "shielded"] as const).flatMap((side) => r[side].steps.map((s, i): Row => ({ id: `${id}, ${side} ${i + 1}`, name: s.what, expect: s.result === "refused" ? "fail" : "ok", tx: s.tx }))),
);
const rows = [...proof.rows, ...proof.v2.rows, ...lab].filter((r): r is Sent => r.tx !== undefined);
const outcome = async (r: Sent): Promise<string> => {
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
