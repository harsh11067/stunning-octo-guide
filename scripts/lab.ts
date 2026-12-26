/**
 * The Replay Lab: twelve thefts, eleven from the news and Q-Day, each replayed on testnet against two
 * accounts, one without version 3's shield and one with it. About four
 * minutes. Writes `lab` in proof.json. Needs no secrets.
 *
 *   npm run lab                  all of them
 *   npm run lab -- bybit ronin   only these; the others keep their results
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INCIDENTS, type LabNet, NEEDS_VERIFIER, type Replay, STAKE, type SideName, type VerifierTool, incident, runSide } from "../packages/lab/src/index.ts";
import { PASSPHRASE, RPC_URL, explorer, loadDeployments, loadV2 } from "./lib.ts";

const PROOF = new URL("../proof.json", import.meta.url);
/** Friendbot and the RPC node are shared with everyone. */
const AT_ONCE = 8;

const d = loadDeployments();
const v2 = loadV2();
const wanted = process.argv.slice(2);
const ids = wanted.length > 0 ? wanted.map((id) => incident(id).id) : INCIDENTS.map((i) => i.id);

/** Builds qs-verify, and gives it a key of its own. */
function verifier(dir: string): VerifierTool | undefined {
  let binary: string | undefined;
  try {
    const out = execFileSync("cargo", ["build", "--release", "-p", "qs-verify", "--message-format=json"], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
    binary = out.split("\n").flatMap((l) => (l.startsWith("{") ? [JSON.parse(l) as { executable?: string | null; target?: { name: string } }] : [])).find((m) => m.executable && m.target?.name === "qs-verify")?.executable ?? undefined;
  } catch {
    // No Rust here.
  }
  if (!binary) return undefined;
  const program = binary;
  const key = join(dir, "verifier.key");
  const keyHash = execFileSync(program, ["keygen", "--key", key], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const run = (args: string[], input: string) =>
    new Promise<{ code: number | null; out: string; err: string }>((resolve, reject) => {
      const p = spawn(program, args);
      let [out, err] = ["", ""];
      p.stdout.on("data", (b) => (out += b));
      p.stderr.on("data", (b) => (err += b));
      p.on("error", reject);
      p.on("close", (code) => resolve({ code, out, err }));
      p.stdin.end(input);
    });
  return {
    keyHash,
    async run(entry, { sign, allow, payees = [] }) {
      const args = [sign ? "sign" : "inspect", "-", "--key", key];
      if (sign) args.push("--unattended", ...(allow ? ["--allow", allow] : []), ...payees.flatMap((p) => ["--payee", p]));
      const r = await run(args, Buffer.from(entry).toString("base64"));
      if (process.env.LAB_VERBOSE) console.log(r.err, r.out);
      return { text: gist(`${r.err}\n${sign ? "" : r.out}`), entry: sign && r.code === 0 ? Uint8Array.from(Buffer.from(r.out.trim(), "base64")) : undefined };
    },
  };
}

/** The line that decides: a refusal, or else the first warning. */
function gist(report: string): string {
  const lines = report.split("\n").map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => /^qs-verify:|refuse/i.test(l)) ?? lines.find((l) => /warning|!/i.test(l)) ?? lines.at(-1) ?? "";
}

const dir = mkdtempSync(join(tmpdir(), "qs-lab-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
const net: LabNet = {
  rpcUrl: RPC_URL,
  passphrase: PASSPHRASE,
  token: d.native_token,
  factory: v2.factory,
  canaries: [d.canary_ed25519, d.canary_p256],
  wasm: { canary: d.wasm.canary, market: v2.wasm.drill_market },
  verifier: verifier(dir),
};
const skipped = net.verifier ? [] : ids.filter((id) => NEEDS_VERIFIER.includes(id));
if (skipped.length > 0) console.log(`Without Rust there is no qs-verify, so this is left out: ${skipped.join(", ")}`);

const results: Record<string, Partial<Replay>> = {};
const failed: string[] = [];
const jobs = ids.filter((id) => !skipped.includes(id)).flatMap((id) => (["shielded", "baseline"] as SideName[]).map((side) => ({ id, side })));
const started = Date.now();
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { id, side } = job;
      try {
        (results[id] ??= {})[side] = await runSide(id, side, net);
        console.log(`  ${id}, ${side === "baseline" ? "without" : "with"} the shield: done`);
      } catch (e) {
        failed.push(`${id} (${side}): ${e instanceof Error ? (process.env.LAB_VERBOSE ? e.stack : e.message) : e}`);
        console.log(`  ${id}, ${side}: FAILED`);
      }
    }
  }),
);

const done = ids.flatMap((id) => {
  const r = results[id];
  return r?.baseline && r.shielded ? [[id, r as Replay] as const] : [];
});
for (const [id, r] of done) {
  const i = incident(id);
  console.log(`\n\x1b[1m${i.name}\x1b[0m${i.when ? `, ${i.when}` : ""}. ${i.loss}`);
  for (const [title, side] of [[i.baseline, r.baseline], ["With the shield", r.shielded]] as const) {
    console.log(`  ${title}: ${side.lost} of ${STAKE} XLM stolen`);
    for (const s of side.steps) {
      const mark = { done: "\x1b[32m✔\x1b[0m", refused: `\x1b[31m✘ ${s.error}\x1b[0m`, said: "·" }[s.result];
      console.log(`    ${mark} ${s.what}${s.tx ? `\n        ${explorer(s.tx)}` : ""}`);
    }
  }
}

const proof = JSON.parse(readFileSync(PROOF, "utf8"));
const kept = proof.lab?.factory === net.factory ? proof.lab.replays : {};
const all = { ...kept, ...Object.fromEntries(done) } as Record<string, Replay>;
const replays = Object.fromEntries(INCIDENTS.flatMap((i) => (all[i.id] ? [[i.id, all[i.id]!]] : [])));
const sum = (side: SideName) => Math.round(Object.values(replays).reduce((n, r) => n + r[side].lost, 0) * 1e7) / 1e7;
proof.lab = {
  ran_at: new Date().toISOString(),
  factory: net.factory,
  stake_each: Number(STAKE),
  total: { replays: Object.keys(replays).length, at_stake: Number(STAKE) * Object.keys(replays).length, lost_baseline: sum("baseline"), lost_shielded: sum("shielded") },
  replays,
};
if (done.length > 0) writeFileSync(PROOF, `${JSON.stringify(proof, null, 2)}\n`);
const { total } = proof.lab;
console.log(`\n${total.replays} replays, ${total.at_stake} XLM at stake on each side. Stolen: ${total.lost_baseline} without the shield, ${total.lost_shielded} with it. (${Math.round((Date.now() - started) / 1_000)} s)`);
if (failed.length > 0) {
  console.error(`\n${failed.join("\n")}`);
  process.exitCode = 1;
}
