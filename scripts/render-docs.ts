/** Fills the generated tables in README.md and docs/ from proof.json. */
import { readFileSync, writeFileSync } from "node:fs";
import { INCIDENTS, type LaneResult, type Replay } from "../packages/lab/src/index.ts";

interface Row {
  id: string;
  name: string;
  expect: "ok" | "fail" | "rejected";
  error?: string;
  tx?: string;
  explorer?: string;
  cpu?: number;
  fee_stroops?: string;
  tx_bytes?: number;
}
interface Lab {
  ran_at: string;
  stake_each: number;
  total: { replays: number; at_stake: number; lost_baseline: number; lost_shielded: number };
  replays: Record<string, Replay>;
}
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const proof = JSON.parse(read("proof.json")) as { generated_at: string; contracts: Record<string, string>; rows: Row[]; v2: { generated_at: string; contracts: Record<string, string>; rows: Row[] }; lab: Lab };
const d = JSON.parse(read("deployments.json"));

function fill(path: string, name: string, body: string): void {
  const [start, end] = [`<!-- ${name}:start -->`, `<!-- ${name}:end -->`];
  const text = read(path);
  const [a, b] = [text.indexOf(start), text.indexOf(end)];
  if (a < 0 || b < a) throw new Error(`${path} has no ${name} markers`);
  writeFileSync(new URL(`../${path}`, import.meta.url), `${text.slice(0, a + start.length)}\n${body}\n${text.slice(b)}`);
}

const link = (r: Row) => (r.tx ? `[\`${r.tx.slice(0, 8)}…\`](${r.explorer})` : "never entered a ledger");
const table = (run: { generated_at: string; rows: Row[] }) =>
  [
    `Run of ${run.generated_at.slice(0, 16).replace("T", " ")} UTC.`,
    "",
    "| # | Step | Outcome on chain | Tx |",
    "|---|---|---|---|",
    ...run.rows.map((r) => `| ${r.id} | ${r.name} | ${r.expect === "ok" ? "✅" : `❌ \`${r.error}\``} | ${link(r)} |`),
  ].join("\n");
fill("docs/PROOF.md", "proof", table(proof));
fill("docs/PROOF.md", "proof-v2", table(proof.v2));

const c = (id: string) => `[\`${id}\`](https://stellar.expert/explorer/testnet/${id.startsWith("G") ? "account" : "contract"}/${id})`;
const { lab } = proof;
const run = INCIDENTS.flatMap((i) => (lab.replays[i.id] ? [{ i, r: lab.replays[i.id]! }] : []));
const n = (x: number) => x.toLocaleString("en-US");
fill(
  "README.md",
  "lab",
  [
    `| What happened | Reported loss | Without the shield | With it |`,
    "|---|---|---|---|",
    ...run.map(({ i, r }) => `| [${i.name}](./docs/v3/REPLAY-LAB.md#${i.id})${i.when ? `, ${i.when}` : ""} | ${i.loss} | ${n(r.baseline.lost)} | **${n(r.shielded.lost)}** |`),
    `| **All ${lab.total.replays}**, of ${n(lab.total.at_stake)} XLM on each side | | **${n(lab.total.lost_baseline)}** | **${n(lab.total.lost_shielded)}** |`,
  ].join("\n"),
);
const side = (title: string, l: LaneResult) =>
  [
    `**${title}: ${n(l.lost)} of ${n(lab.stake_each)} XLM stolen.** Account ${c(l.account)}`,
    "",
    ...l.steps.map((s, k) => {
      const tx = s.tx ? ` ([\`${s.tx.slice(0, 8)}…\`](https://stellar.expert/explorer/testnet/tx/${s.tx}))` : "";
      return `${k + 1}. ${{ done: "✅", refused: `❌ \`${s.error}\``, said: "💬" }[s.result]} ${s.what}${tx}`;
    }),
  ].join("\n");
fill(
  "docs/v3/REPLAY-LAB.md",
  "lab",
  [
    `Run of ${lab.ran_at.slice(0, 16).replace("T", " ")} UTC. ✅ happened on chain, ❌ was refused on chain, 💬 isn't a transaction.`,
    ...run.map(({ i, r }) =>
      [
        `<a id="${i.id}"></a>`,
        `### ${i.name}${i.when ? `, ${i.when}` : ""}`,
        "",
        `**Reported loss:** ${i.loss}. ${i.how} (${i.sources.map((s) => `[${s.name}](${s.url})`).join(", ")})`,
        "",
        `**The replay.** ${i.replay}`,
        "",
        side(i.baseline, r.baseline),
        "",
        side("With the shield", r.shielded),
        "",
        `**What stops it.** ${i.defense}`,
        "",
        `**What it doesn't solve.** ${i.still}`,
      ].join("\n"),
    ),
  ].join("\n\n"),
);

const all = [...proof.rows, ...proof.v2.rows];
fill(
  "README.md",
  "numbers",
  [
    "| | |",
    "|---|---|",
    `| **${lab.total.replays}** | kinds of theft replayed against two accounts each. Stolen: ${n(lab.total.lost_baseline)} of ${n(lab.total.at_stake)} XLM without the shield, ${n(lab.total.lost_shielded)} with it |`,
    `| **${all.length}** | steps of two demos on testnet. ${all.filter((r) => r.tx).length} have a transaction you can open, the others are refused before they become one |`,
    `| **${all.filter((r) => r.expect !== "ok").length}** | of them are attacks and mistakes, each refused with exactly the expected error |`,
    `| **49.1 billion XLM** | guarded by Ed25519 alone on Mainnet, counted from one complete ledger |`,
  ].join("\n"),
);

fill(
  "docs/PROOF.md",
  "contracts",
  [
    "| Contract | ID |",
    "|---|---|",
    `| \`quanta-factory\` | ${c(d.factory)} |`,
    `| \`quantum-canary\` on Ed25519, **real**: nobody knows its key | ${c(d.canary_ed25519)} |`,
    `| \`quantum-canary\` on P-256, **real**: nobody knows its key | ${c(d.canary_p256)} |`,
    `| \`mldsa-verifier\`, for OpenZeppelin accounts | ${c(d.mldsa_verifier)} |`,
    `| \`canary-policy\`, for OpenZeppelin accounts | ${c(d.canary_policy)} |`,
    `| Example \`quanta-account\`, now PostQuantum | ${c(proof.contracts.example_account!)} |`,
    `| Example OpenZeppelin account that uses both | ${c(proof.contracts.example_openzeppelin_account!)} |`,
    `| Demo canary, **SIMULATION**: its key is public | ${c(proof.contracts.demo_canary_SIMULATION!)} |`,
    `| Demo canary on P-256, **SIMULATION**: its key is public | ${c(proof.contracts.demo_canary_p256_SIMULATION!)} |`,
  ].join("\n"),
);

const live = proof.v2.contracts;
fill(
  "docs/PROOF.md",
  "contracts-v2",
  [
    "| Contract | ID |",
    "|---|---|",
    `| \`quanta-factory-v2\` | ${c(d.v2.factory)} |`,
    `| \`incident-registry\` | ${c(d.v2.incidents)} |`,
    `| \`lifeboat\`, for ordinary accounts | ${c(d.v2.lifeboat)} |`,
    `| Example vault, robbed and rescued | ${c(live.example_vault!)} |`,
    `| Its haven | ${c(live.example_haven!)} |`,
    `| Example vault in two-key mode | ${c(live.example_two_keys!)} |`,
    `| \`release-registry\` of the **DRILL**, with a council we made up | ${c(live.release_registry_DRILL!)} |`,
    `| Account A, follows every release | ${c(live.follower_A!)} |`,
    `| Account B, follows with rules | ${c(live.follower_B_strict!)} |`,
    `| Account C, pinned | ${c(live.pinned_C!)} |`,
  ].join("\n"),
);

fill(
  "docs/BENCHMARKS.md",
  "testnet",
  [
    "| Row | Operation | CPU instructions | % of limit | Fee charged (XLM) | Tx bytes |",
    "|---|---|---|---|---|---|",
    ...[...proof.rows, ...proof.v2.rows]
      .filter((r) => r.expect === "ok" && r.cpu)
      .map((r) => `| ${r.id} | ${r.name} | ${n(r.cpu!)} | ${((r.cpu! / 400e6) * 100).toFixed(1)}% | ${(Number(r.fee_stroops) / 1e7).toFixed(5)} | ${n(r.tx_bytes!)} |`),
  ].join("\n"),
);
