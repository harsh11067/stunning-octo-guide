import { useState } from "react";
import { TxLink } from "../console/ui.tsx";
import { type Activity, activity, nameOf } from "../lib/activity.ts";
import { REAL, readCanary } from "../lib/canary.ts";
import { DAY, idUrl } from "../lib/config.ts";
import { PHASES } from "../story/copy.ts";
import { Choice, Page, type PageProps, useLoad } from "./Page.tsx";

const WINDOWS = [["1", "Last 24 hours"], ["7", "Last 7 days"]] as const;
const SHOW = 40;
const NAMES = PHASES.map((p) => p.name);

export default function Network({ look, ready }: PageProps) {
  const [days, setDays] = useState<"1" | "7">("1");
  const [all, setAll] = useState(false);
  const { value: a, error, loading } = useLoad(() => activity(Number(days) * DAY), [days], 20_000);
  const canaries = useLoad(() => Promise.all([readCanary(REAL["Ed25519"].id), readCanary(REAL["P-256"].id)]), [], 30_000).value;
  const tripped = canaries?.filter((c) => c.tripped).length;
  return (
    <Page
      title="What is happening right now" look={look} ready={ready} view={["stellar", 0.35]}
      lead="New accounts, lockdowns and canaries on testnet, as the network itself reports them. This page asks a Stellar node directly. We keep no database."
    >
      {error && <p className="panel note bad" role="alert">{error}</p>}
      <dl className="tiles">
        <Tile name="Ledger" value={a?.ledger.toLocaleString("en-US")} note={a && `Protocol ${a.protocol}`} />
        <Tile name="Accounts created" value={a?.created.toLocaleString("en-US")} note="by this factory, ever" />
        <Tile name="Canaries" value={tripped === undefined ? undefined : tripped ? `${tripped} tripped` : "Both alive"} note={<a href="#/canary">See them</a>} />
      </dl>
      <div className="cols uneven">
        <section className="panel" aria-labelledby="feed">
          <h2 id="feed">Activity</h2>
          <Choice label="Period" options={WINDOWS} value={days} onChange={(v) => { setDays(v); setAll(false); }} />
          {!a && loading && <p role="status">Reading events…</p>}
          {a && a.entries.length === 0 && <p>Nothing in this period. <a href="#/account">Arm an account</a> and it will show up here.</p>}
          {a && a.entries.length > 0 && (
            <ul className="steps" data-testid="feed">
              {a.entries.slice(0, all ? undefined : SHOW).map((e) => (
                <li key={e.key}>
                  <span className={e.alert ? "goldtext" : ""}>{e.text}</span>
                  <TxLink hash={e.tx}>Transaction</TxLink>
                  <small><a href={idUrl(e.id)} target="_blank" rel="noreferrer" className="mono" title={e.id}>{nameOf(e.id)}</a>, {e.at.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
                </li>
              ))}
            </ul>
          )}
          {a && !all && a.entries.length > SHOW && <div><button type="button" className="btn line" onClick={() => setAll(true)}>Show all {a.entries.length}</button></div>}
          {a?.cut && <p className="small">The node has already dropped the oldest part of this period.</p>}
        </section>
        {a && <Phases a={a} days={days} />}
      </div>
    </Page>
  );
}

const Tile = ({ name, value, note }: { name: string; value?: string; note?: React.ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{value ?? "…"}</dd>
    {note && <dd className="small">{note}</dd>}
  </div>
);

function Phases({ a, days }: { a: Activity; days: string }) {
  const counts = NAMES.map((_, i) => a.accounts.filter((x) => x.phase === i).length);
  const most = Math.max(1, ...counts);
  const locked = a.accounts.filter((x) => x.lockdown !== "None").length;
  return (
    <section className="panel" aria-labelledby="phases-now">
      <h2 id="phases-now">Where they stand</h2>
      <p>The {a.accounts.length.toLocaleString("en-US")} accounts created in the last {days === "1" ? "24 hours" : "7 days"}, by phase today.</p>
      <figure className="chart">
        {NAMES.map((name, i) => (
          <div className="hbar short" key={name}>
            <span>{name}</span>
            <span className="track"><i style={{ width: `${(counts[i]! / most) * 100}%` }} /></span>
            <span>{counts[i]}</span>
          </div>
        ))}
      </figure>
      <p className="small">{locked === 0 ? "None of them is locked down." : `${locked} of them ${locked === 1 ? "is" : "are"} locked down, which means Ed25519 is refused.`}</p>
      <p className="small">Most accounts here come from demos and tests, ours included. Testnet has no real users to count.</p>
    </section>
  );
}
