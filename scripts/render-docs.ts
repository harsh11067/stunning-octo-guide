/** Fills the generated tables in readme.md and docs/BENCHMARKS.md from proof.json. */
import { readFileSync, writeFileSync } from "node:fs";

interface Row {
  id: string;
  name: string;
  expect: "ok" | "fail";
  error?: string;
  tx: string;
  explorer: string;
  cpu?: number;
  fee_stroops?: string;
  tx_bytes?: number;
}
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const proof = JSON.parse(read("proof.json")) as { generated_at: string; contracts: Record<string, string>; rows: Row[] };
const d = JSON.parse(read("deployments.json"));

function fill(path: string, name: string, body: string): void {
  const [start, end] = [`<!-- ${name}:start -->`, `<!-- ${name}:end -->`];
  const text = read(path);
  const [a, b] = [text.indexOf(start), text.indexOf(end)];
  if (a < 0 || b < a) throw new Error(`${path} has no ${name} markers`);
  writeFileSync(new URL(`../${path}`, import.meta.url), `${text.slice(0, a + start.length)}\n${body}\n${text.slice(b)}`);
}

const link = (r: Row) => `[\`${r.tx.slice(0, 8)}…\`](${r.explorer})`;
fill(
  "readme.md",
  "proof",
  [
    `Run of ${proof.generated_at.slice(0, 16).replace("T", " ")} UTC.`,
    "",
    "| # | Step | Outcome on chain | Tx |",
    "|---|---|---|---|",
    ...proof.rows.map((r) => `| ${r.id} | ${r.name} | ${r.expect === "ok" ? "✅" : `❌ \`${r.error}\``} | ${link(r)} |`),
  ].join("\n"),
);

const c = (id: string) => `[\`${id}\`](https://stellar.expert/explorer/testnet/contract/${id})`;
fill(
  "readme.md",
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

const n = (x: number) => x.toLocaleString("en-US");
fill(
  "docs/BENCHMARKS.md",
  "testnet",
  [
    "| Row | Operation | CPU instructions | % of limit | Fee charged (XLM) | Tx bytes |",
    "|---|---|---|---|---|---|",
    ...proof.rows
      .filter((r) => r.expect === "ok")
      .map((r) => `| ${r.id} | ${r.name} | ${n(r.cpu!)} | ${((r.cpu! / 400e6) * 100).toFixed(1)}% | ${(Number(r.fee_stroops) / 1e7).toFixed(5)} | ${n(r.tx_bytes!)} |`),
  ].join("\n"),
);
