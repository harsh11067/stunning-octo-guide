import { type ReleasePolicy, objections } from "@quantaswitch/sdk";
import { useState } from "react";
import { Id, TxLink } from "../console/ui.tsx";
import { type Drill, VERSIONS, type Version, contracts, diff, readDrill, report, sameFiles, txOf } from "../lib/releases.ts";
import { Choice, type Loaded, Page, type PageProps, useLoad } from "./Page.tsx";

export default function Releases({ look, ready }: PageProps) {
  const drill = useLoad(readDrill, [], 60_000);
  return (
    <Page
      title="New code has to ask you" look={look} ready={ready} view={["phases", 0.55]}
      lead="An account that can't be upgraded keeps its bugs. One that can be upgraded trusts whoever writes the update. Here each account judges every release by its own rules, and stays where it is if the answer is no."
    >
      {drill.error && <p className="panel note bad" role="alert">{drill.error}</p>}
      <Lanes drill={drill.value} />
      <Dossier drill={drill.value} />
      <div className="cols">
        <Rules drill={drill} />
        <section className="panel">
          <h2>How a release gets out</h2>
          <dl className="stages">
            <dt>Council</dt><dd>Post-quantum accounts, each with its own key. The registry has no other owner and refuses members with an Ed25519 key.</dd>
            <dt>Soak</dt><dd>New code first runs on the canary ring for a week. Only code that did can go to everybody.</dd>
            <dt>Notice</dt><dd>Two weeks in public. In that time any account can pin itself, and anyone can make it do so when its rules are broken.</dd>
            <dt>Rollback</dt><dd>Fewer council members can take a release back at once, but only to code that ran before.</dd>
          </dl>
          <p className="small">Followers don't store their code. They store a reference to the registry's entry (CAP-85), so one transaction updates all of them, and their own rules decide who listens.</p>
        </section>
      </div>
    </Page>
  );
}

const MOMENTS = [
  ["49", "2.1.0 goes live"],
  ["50", "2.2.0 is announced"],
  ["50b", "2.2.0 goes live"],
  ["52", "The council rolls back"],
] as const;
const ACCOUNTS = [
  ["A", "Follows any release", ["2.0.0", "2.1.0", "2.1.0", "2.2.0", "2.1.0"]],
  ["B", "Follows, with rules", ["2.0.0", "2.1.0", "pinned", "pinned", "pinned"]],
  ["C", "Pinned from the start", ["2.0.0", "2.0.0", "2.0.0", "2.0.0", "2.0.0"]],
] as const;
const SHADE: Record<string, string> = { "2.0.0": "s1", "2.1.0": "s3", pinned: "s3", "2.2.0": "s4" };

/** Three accounts through the same two releases, as it happened on testnet. */
function Lanes({ drill }: { drill?: Drill }) {
  return (
    <section className="panel wide" data-testid="lanes">
      <h2>One bad release, three accounts</h2>
      <p>For this drill the council was "hacked": it announced a version 2.2.0 that no longer checks the instant budget, and claimed that nothing had changed. Account B requires an auditor's approval. There was none, so B stayed on 2.1.0 before the bad code ever ran.</p>
      <div className="scrollx">
        <table className="lanes stack">
          <thead>
            <tr>
              <th>Account</th>
              <th>At first</th>
              {MOMENTS.map(([id, name]) => <th key={id}>{name} <TxLink hash={txOf(id)}><span className="small">See it</span></TxLink></th>)}
              <th>Runs now</th>
            </tr>
          </thead>
          <tbody>
            {ACCOUNTS.map(([name, rule, runs], row) => (
              <tr key={name}>
                <th scope="row"><b>{name}</b><span className="small">{rule}</span></th>
                {runs.map((v, i) => (
                  <td key={i} data-label={i === 0 ? "At first" : MOMENTS[i - 1]![1]} className={runs[i - 1] !== undefined && SHADE[runs[i - 1]!] === SHADE[v] ? "" : "turn"}>
                    <i className={SHADE[v]} />
                    <span>{v === "pinned" ? "2.1.0, pinned" : v}</span>
                  </td>
                ))}
                <td data-label="Runs now"><span className="goldtext" data-testid={`runs-${name}`}>{drill?.running[row] ?? "…"}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small">A drill on testnet with real transactions. "Runs now" is read from the three accounts while you look.</p>
      <div className="row">
        {[["A", contracts.follower_A], ["B", contracts.follower_B_strict], ["C", contracts.pinned_C]].map(([name, id]) => (
          <span key={name} className="row" style={{ gap: 12 }}><b className="goldtext">{name}</b><Id id={id!} /></span>
        ))}
      </div>
    </section>
  );
}

function Dossier({ drill }: { drill?: Drill }) {
  const [v, setV] = useState<Version>("2.2.0-drill");
  const [same, setSame] = useState<Partial<Record<Version, boolean>>>({});
  const r = report(v);
  const changes = diff(v);
  const claimed = drill?.releases[v].meta.deny_to_allow;
  const opened = r.denyToAllow.length;
  return (
    <section className="panel wide" data-testid="dossier">
      <h2>What did the new code start to allow?</h2>
      <p>A diff shows what changed in the text. This shows what changed in the answers: a tool puts the old and the new code under the same accounts, asks both to approve the same {r.decisions.toLocaleString("en-US")} requests, and lists every no that became a yes.</p>
      <Choice label="Release" options={[["2.2.0-drill", "2.2.0, the bad one"], ["2.1.0", "2.1.0, the good one"]]} value={v} onChange={setV} />
      <div className="race">
        <p className={opened > 0 ? "big-figure bad" : "big-figure"} data-testid="opened">{opened}</p>
        <p>{opened > 0 ? "requests that the old code refused are allowed by this one." : "refusals became approvals. This version differs from the last one in its version number only."}{claimed !== undefined && opened !== claimed && <span className="goldtext"> The council claimed {claimed}.</span>}</p>
      </div>
      {opened > 0 && <ul className="steps">{r.denyToAllow.slice(0, 6).map((t) => <li key={t}><span className="mono">{t}</span></li>)}</ul>}
      {opened > 6 && <p className="small">And {opened - 6} more, in the report.</p>}
      <details>
        <summary className="link">What changed in the interface</summary>
        <pre className="code" tabIndex={0} style={{ marginTop: 14 }}>{changes || "Nothing."}</pre>
        {changes.includes("-pub struct Spent") && <p className="small" style={{ marginTop: 12 }}>The event for money spent from the budget is gone. That alone gives the change away.</p>}
      </details>
      <div aria-live="polite">
        {same[v] !== undefined && <p className={same[v] ? "note good" : "note bad"}>{same[v] ? "The report and the interface diff have the hashes that are on chain." : "These files are not the ones the council committed to."}</p>}
      </div>
      <div className="row">
        <button type="button" className="btn line" disabled={!drill} onClick={() => void sameFiles(v, drill!.releases[v].meta).then((ok) => setSame((s) => ({ ...s, [v]: ok })))}>Check the files against the chain</button>
        <span className="small">Make the report yourself: <code className="mono">scripts/release-dossier.sh</code></span>
      </div>
    </section>
  );
}

function Rules({ drill }: { drill: Loaded<Drill> }) {
  const [days, setDays] = useState(14);
  const [auditor, setAuditor] = useState(false);
  const [closed, setClosed] = useState(true);
  const [back, setBack] = useState(true);
  const judge = (d: Drill, v: Version): string[] => {
    const policy: ReleasePolicy = {
      ...d.policy,
      min_notice_secs: BigInt(days) * d.daySecs,
      min_auditors: auditor ? 1 : 0,
      max_deny_to_allow: closed ? 0 : 0xffffffff,
      require_rollback_safe: back,
    };
    return objections(policy, d.releases[v].asScheduled, d.releases[v].approvals);
  };
  return (
    <section className="panel" data-testid="rules">
      <h2>Write your own rules</h2>
      <p>Judge the two releases of the drill the way your account would.</p>
      <div className="field">
        <label htmlFor="notice" className="split"><span>Notice I want</span><span className="goldtext">{days} {days === 1 ? "day" : "days"}</span></label>
        <input id="notice" type="range" className="range" min={0} max={30} value={days} onChange={(e) => setDays(Number(e.target.value))} />
      </div>
      <label className="check"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /><span>The council must state that nothing new is allowed</span></label>
      <label className="check"><input type="checkbox" checked={auditor} onChange={(e) => setAuditor(e.target.checked)} /><span>An auditor I chose must have approved it</span></label>
      <label className="check"><input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} /><span>It must be possible to go back</span></label>
      <div aria-live="polite" className="group">
        {drill.value && VERSIONS.map((v) => {
          const why = judge(drill.value!, v);
          const slipped = v === "2.2.0-drill" && why.length === 0;
          return (
            <p key={v} className={slipped ? "note bad" : "note good"} data-testid={`verdict-${v}`}>
              <strong>{v}: {why.length === 0 ? "you follow." : "you stay."}</strong>{" "}
              {why.length > 0 ? `Because ${why.join(", and ")}.` : slipped ? "The bad release gets through. The council's own word isn't enough: ask for an auditor." : ""}
            </p>
          );
        })}
      </div>
    </section>
  );
}
