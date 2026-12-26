import { useState } from "react";
import proof from "../../../proof.json";
import { Id, TxLink } from "../console/ui.tsx";
import { HORIZON_URL, d } from "../lib/config.ts";
import { Choice, Page, type PageProps } from "./Page.tsx";

type Row = { id: string; name: string; expect: string; error?: string; cpu?: number; tx?: string };
/** v2's `rejected` rows have no transaction: no validator would even take them. */
const ROWS: Row[] = [...proof.rows, ...proof.v2.rows];
const SENT = ROWS.filter((r): r is Row & { tx: string } => r.tx !== undefined);
const FILTERS = [["all", "Everything"], ["fail", "Attacks"], ["ok", "Accepted"]] as const;
type Check = "same" | "different" | "gone" | "unknown";
const SAYS: Record<Check, string> = { same: "Confirmed", different: "Doesn't match", gone: "Not on testnet any more", unknown: "No answer" };

/** Asks Horizon what became of a transaction. */
async function check(tx: string, expect: string): Promise<Check> {
  try {
    const res = await fetch(`${HORIZON_URL}/transactions/${tx}`, { signal: AbortSignal.timeout(20_000) });
    if (res.status === 404) return "gone";
    if (!res.ok) return "unknown";
    return ((await res.json()) as { successful: boolean }).successful === (expect === "ok") ? "same" : "different";
  } catch {
    return "unknown";
  }
}

/** The demo run that proof.json records. Nothing on this page is typed by hand. */
export default function Proof({ look, ready }: PageProps) {
  const [filter, setFilter] = useState<"all" | "ok" | "fail">("all");
  const [checks, setChecks] = useState<Record<string, Check>>({});
  const [running, setRunning] = useState(false);
  const rows = SENT;
  const refused = rows.filter((r) => r.expect === "fail").length;
  const done = Object.values(checks);
  const same = done.filter((c) => c === "same").length;
  const checkAll = async () => {
    setRunning(true);
    setChecks({});
    for (let i = 0; i < rows.length; i += 6)
      await Promise.all(rows.slice(i, i + 6).map(async (r) => {
        const c = await check(r.tx, r.expect);
        setChecks((old) => ({ ...old, [r.id]: c }));
      }));
    setRunning(false);
  };
  const date = new Date(proof.v2.generated_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <Page
      title="Check it yourself" look={look} ready={ready} view={["end", 0.2]}
      lead={`${rows.length} transactions on Stellar testnet, sent by two scripts, the last on ${date}. ${refused} of them are attacks that had to fail, and the contracts refused each one on chain.`}
    >
      <section className="panel wide" aria-label="Transactions">
        <div className="row">
          <button type="button" className="btn solid" disabled={running} onClick={checkAll}>{running ? `Checking, ${done.length} of ${rows.length}` : "Check them all now"}</button>
          <span className="small">Your browser asks Stellar's own Horizon server, not us.</span>
        </div>
        <div aria-live="polite">
          {done.length === rows.length && (
            <p className={same === rows.length ? "note good" : "note bad"}>
              {same === rows.length ? `All ${rows.length} transactions ended on chain the way this table says.` : `${same} of ${rows.length} confirmed. Testnet is reset now and then, and old transactions disappear with it.`}
            </p>
          )}
        </div>
        <Choice label="Show" options={FILTERS} value={filter} onChange={setFilter} />
        <div className="scrollx">
          <table className="table stack">
            <thead><tr><th>Step</th><th>What was sent</th><th>Outcome</th><th className="num">CPU instructions</th><th>Transaction</th></tr></thead>
            <tbody>
              {ROWS.filter((r) => filter === "all" || (r.expect === "ok") === (filter === "ok")).map((r) => (
                <tr key={r.id}>
                  <td data-label="Step">{r.id}</td>
                  <td>{r.name}</td>
                  <td data-label="Outcome" className={r.expect === "ok" ? "" : "goldtext"}>{r.error ? `Refused: ${r.error}` : "Accepted"}</td>
                  <td className="num" data-label="CPU instructions">{r.cpu?.toLocaleString("en-US")}</td>
                  <td data-label="Transaction">{r.tx ? <TxLink hash={r.tx}><span className="mono">{r.tx.slice(0, 8)}…</span></TxLink> : <span className="small">Never entered a ledger</span>}{checks[r.id] && <span className="small" style={{ display: "block" }}>{SAYS[checks[r.id]!]}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="cols">
        <section className="panel">
          <h2>Run it again</h2>
          <p>The scripts make fresh keys each time and need no secrets. The last command checks every claim here against testnet, the code of each contract included.</p>
          <pre className="code">npm run demo{"\n"}npm run demo:v2{"\n"}npm run verify</pre>
          <p className="small">Rows that say SIMULATION use a canary whose key is public on purpose. Nobody has broken Ed25519. From row 40 on, a day lasts seconds, so that the waiting times pass.</p>
        </section>
        <section className="panel">
          <h2>Contracts</h2>
          <dl className="facts">
            {([
              ["Account factory", d.factory], ["Ed25519 canary", d.canary_ed25519], ["P-256 canary", d.canary_p256],
              ["ML-DSA verifier", d.mldsa_verifier], ["Canary policy", d.canary_policy],
              ["Account factory, v2", d.v2.factory], ["Incident registry", d.v2.incidents], ["Example vault", proof.v2.contracts.example_vault],
              ["Example account", proof.contracts.example_account], ["OpenZeppelin account", proof.contracts.example_openzeppelin_account],
            ] as const).map(([name, id]) => (
              <div key={id} style={{ display: "contents" }}><dt>{name}</dt><dd><Id id={id} /></dd></div>
            ))}
          </dl>
          <p className="small">Testnet only and not audited.</p>
        </section>
      </div>
    </Page>
  );
}
