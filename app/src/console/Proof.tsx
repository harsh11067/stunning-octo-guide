import { useEffect } from "react";
import proof from "../../../proof.json";
import type { Look } from "../App.tsx";
import { d, idUrl, short } from "../lib/config.ts";
import { TxLink } from "./ui.tsx";

const refused = proof.rows.filter((r) => r.expect === "fail").length;

/** The demo run that proof.json records. Nothing on this page is typed by hand. */
export default function Proof({ look, ready }: { look: Look; ready: boolean }) {
  useEffect(() => void (ready && look("end", 0.2)), [ready]);
  return (
    <main className="console">
      <div className="panel wide">
        <h2>Check it yourself</h2>
        <p>
          {proof.rows.length} transactions on Stellar testnet, sent by one script on {new Date(proof.generated_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}. {refused} of them are attacks that had to fail, and the contract refused each one on chain. The script is <code className="mono">npm run demo</code>, and it needs no secrets.
        </p>
        <div className="scrollx">
          <table className="table">
            <thead><tr><th>Step</th><th>What was sent</th><th>Outcome</th><th className="num">CPU instructions</th><th>Transaction</th></tr></thead>
            <tbody>
              {proof.rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.id}</td>
                  <td>{r.name}</td>
                  <td className={r.expect === "fail" ? "goldtext" : ""}>{"error" in r && r.error ? `Refused: ${r.error}` : "Accepted"}</td>
                  <td className="num">{"cpu" in r && r.cpu ? r.cpu.toLocaleString("en-US") : ""}</td>
                  <td><TxLink hash={r.tx}><span className="mono">{r.tx.slice(0, 8)}…</span></TxLink></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3>Contracts</h3>
        <dl className="facts">
          {([["Account factory", d.factory], ["The real canary", d.canary_ed25519], ["Demo canary (simulation)", proof.contracts.demo_canary_SIMULATION], ["Example account", proof.contracts.example_account]] as const).map(([name, id]) => (
            <div key={id} style={{ display: "contents" }}>
              <dt>{name}</dt>
              <dd><a href={idUrl(id)} target="_blank" rel="noreferrer" className="mono" title={id}>{short(id)}</a></dd>
            </div>
          ))}
        </dl>
        <p className="small">Testnet only and not audited. Testnet is reset now and then, and old links stop working when that happens.</p>
      </div>
    </main>
  );
}
