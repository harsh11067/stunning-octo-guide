import type { Plan } from "@quantaswitch/radar/plan";
import { planMigration } from "@quantaswitch/radar/plan";
import type { ScanResult, Verdict } from "@quantaswitch/radar/scan";
import { type FormEvent, useEffect, useState } from "react";
import index from "../../../exposure-index.json";
import { Status } from "../console/ui.tsx";
import { parseXlm, xlm } from "../lib/config.ts";
import { radar, scan, scanMainnet } from "../lib/net.ts";
import { run, useStore } from "../lib/store.ts";
import { looksSecret } from "../story/strkey.ts";
import { Choice, Page, type PageProps } from "./Page.tsx";

type Net = "testnet" | "mainnet";
const VERDICT: Record<Verdict, [string, "bad" | "good" | "plain"]> = {
  EXPOSED: ["Exposed", "bad"],
  NOT_ARMED: ["Not armed yet", "bad"],
  PARTLY_PROTECTED: ["Armed", "good"],
  PROTECTED: ["Protected", "good"],
  NO_ED25519_SIGNER: ["No Ed25519 key in charge", "plain"],
  UNKNOWN_CONTRACT: ["Some other contract", "plain"],
  NOT_FOUND: ["Nothing at this address", "plain"],
};

export default function Radar({ look, scene, ready, param }: PageProps) {
  const { busy } = useStore();
  const [net, setNet] = useState<Net>("testnet");
  const [text, setText] = useState(param ?? "");
  const [found, setFound] = useState<ScanResult & { net: Net }>();
  const [problem, setProblem] = useState("");

  const read = (address: string, on: Net) =>
    void run("Reading the ledger", async () => {
      setFound(undefined);
      const r = await (on === "mainnet" ? scanMainnet : scan)(address);
      setFound({ ...r, net: on });
      if (r.public_key) scene.current?.glyphs(r.public_key, true);
    });
  useEffect(() => {
    if (param && !looksSecret(param)) read(param, net);
  }, []);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const address = text.trim();
    if (!address) return setProblem("Paste an address first.");
    setProblem("");
    read(address, net);
  };
  return (
    <Page
      title="See what an address gives away" look={look} ready={ready} view={["address", 0.3]}
      lead="Paste any Stellar address. The Radar reads its signers from the ledger and says whether breaking Ed25519 is enough to take what it holds."
    >
      <div className="cols">
        <section className="panel" aria-label="Scan an address">
          <form onSubmit={submit}>
            <Choice label="Network" options={[["testnet", "Testnet"], ["mainnet", "Mainnet"]]} value={net} onChange={(v) => { setNet(v); setFound(undefined); }} />
            <div className="field">
              <label htmlFor="radar">Stellar address</label>
              <input
                id="radar" className="in" placeholder={net === "testnet" ? "G…, M…, C… or W…" : "G… or M…"} autoComplete="off" spellCheck={false} value={text}
                onChange={(e) => {
                  const secret = looksSecret(e.target.value);
                  setText(secret ? "" : e.target.value);
                  setProblem(secret ? "That looks like a secret key, so it was removed from the field. Never paste it into a page. Your address starts with G." : "");
                }}
              />
            </div>
            {problem && <p className="note bad" role="alert">{problem}</p>}
            <Status />
            <div className="row">
              <button type="submit" className="btn solid" disabled={!!busy}>Scan it</button>
              {net === "mainnet" && <span className="small">Asks Stellar's public Horizon server</span>}
            </div>
          </form>
        </section>
        {found && <Result key={found.address + found.net} r={found} />}
      </div>
      <Exposure />
    </Page>
  );
}

function Result({ r }: { r: ScanResult & { net: Net } }) {
  const [name, tone] = VERDICT[r.verdict];
  return (
    <section className="panel" aria-label="Result" data-testid="verdict">
      <h2 className={tone === "bad" ? "goldtext" : ""} style={{ fontWeight: 400 }}>{name}</h2>
      <p>{r.reasons.join(" ")}</p>
      {r.public_key && (
        <div className="field">
          <span>The public key inside this address</span>
          <code className="mono" style={{ color: "#d9caff" }}>{r.public_key.match(/.{8}/g)!.join(" ")}</code>
        </div>
      )}
      {r.classic && (
        <>
          <ul className="steps">
            {r.classic.balances.slice(0, 6).map((b) => (
              <li key={b.asset}><span>{b.asset.startsWith("pool:") ? "Liquidity pool shares" : b.asset.split(":")[0]}</span><span className="num">{Number(b.amount).toLocaleString("en-US", { maximumFractionDigits: 7 })}</span></li>
            ))}
            {r.classic.balances.length === 0 && <li>It holds nothing.</li>}
          </ul>
          {r.classic.balances.length > 6 && <p className="small">And {r.classic.balances.length - 6} more balances.</p>}
          <p className="small">
            {r.classic.signers.length === 1 ? "One key signs for it." : `${r.classic.signers.length} keys can sign for it.`}
            {r.classic.last_active && ` Last changed on ${new Date(r.classic.last_active).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`}
          </p>
        </>
      )}
      {r.quanta && (
        <dl className="facts">
          <dt>Phase</dt><dd>{r.quanta.phase_name}</dd>
          <dt>Lockdown</dt><dd>{r.quanta.effective_lockdown === "None" ? "No" : r.quanta.effective_lockdown}</dd>
          <dt>Canaries watched</dt><dd>{r.quanta.canaries.length}</dd>
          {r.quanta.at_risk.map((t) => <Risk key={t.token} now={t.now} />)}
        </dl>
      )}
      {r.verdict === "EXPOSED" && (r.net === "testnet" && r.classic ? <Planner from={r.address} /> : (
        <p className="note">QuantaSwitch runs on Testnet only for now, and it isn't audited. <a href="#/learn">Learn what you can do until then</a>.</p>
      ))}
    </section>
  );
}
const Risk = ({ now }: { now: string }) => (
  <>
    <dt>Ed25519 can still take</dt>
    <dd>{xlm(BigInt(now))} XLM</dd>
  </>
);

const tidy = (s: string) => s.replace(/\d+\.\d{7}/g, (n) => xlm(parseXlm(n) ?? 0n));

function Planner({ from }: { from: string }) {
  const { meta, busy } = useStore();
  const [to, setTo] = useState(meta.account ?? "");
  const [plan, setPlan] = useState<Plan>();
  return (
    <form className="group" onSubmit={(e) => { e.preventDefault(); void run("Working out what can move", async () => setPlan(await planMigration(from, to.trim(), radar))); }}>
      <h3>Plan the move</h3>
      <p>Lists every step to an armed account, in order, with whatever stands in the way.</p>
      <div className="field">
        <label htmlFor="target">Your armed account</label>
        <input id="target" className="in" placeholder="C…" autoComplete="off" spellCheck={false} value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <div className="row">
        <button type="submit" className="btn line" disabled={!!busy || !to.trim()}>Make a plan</button>
        {!meta.account && <a href="#/account" className="link small">I don't have one yet</a>}
      </div>
      {plan && (
        <>
          <ol className="steps">{plan.steps.map((s) => <li key={s.text}><span>{tidy(s.text.replaceAll(plan.to, "the new account"))}</span>{s.kind === "manual" && <span className="goldtext">Do this first</span>}</li>)}</ol>
          <p className="small">{tidy(plan.leftover.xlm)} XLM stays behind: {plan.leftover.reason}.</p>
        </>
      )}
    </form>
  );
}

const big = (n: number) => `${(n / 1e9).toFixed(1)} billion`;
/** Rounded down near the top, so that "almost all" never reads as 100%. */
const pct = (a: number, b: number) => (a / b > 0.995 && a < b ? `${(Math.floor((a / b) * 1e4) / 100).toFixed(2)}%` : `${Math.round((a / b) * 100)}%`);

/** The result of tools/exposure-index. Nothing here is typed by hand. */
function Exposure() {
  const { all, locked_forever: locked, exposed, exposed_silent_since_protocol_19: silent, exposed_top_100: top100, exposed_top_1000: top1000 } = index;
  const movable = all.xlm - locked.xlm;
  const active = exposed.xlm - silent.xlm;
  const when = new Date(index.closed_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const bar = (n: number, of: number) => ({ width: `${(n / of) * 100}%` });
  return (
    <section className="panel wide" aria-labelledby="index">
      <h2 id="index">The whole of Mainnet, counted</h2>
      <p className="big-figure" data-testid="exposure">{pct(exposed.xlm, movable)}</p>
      <p>of the XLM that accounts can still move is guarded by Ed25519 alone. That is {big(exposed.xlm)} XLM in {exposed.accounts.toLocaleString("en-US")} accounts, read from the complete ledger of {when}.</p>

      <figure className="chart">
        <figcaption>Exposed XLM, by when the account last sent a transaction</figcaption>
        <div className="stackbar" role="img" aria-label={`${big(active)} XLM in accounts that sent a transaction since June 2022, ${big(silent.xlm)} in accounts that have not`}>
          <i className="s1" style={bar(active, exposed.xlm)} />
          <i className="s2" style={bar(silent.xlm, exposed.xlm)} />
        </div>
        <ul className="legend">
          <li><i className="s1" /><span><b>{big(active)}</b> sent something since June 2022</span></li>
          <li><i className="s2" /><span><b>{big(silent.xlm)}</b> silent since then, or always. {silent.accounts.toLocaleString("en-US")} accounts whose owners may never come back to migrate.</span></li>
        </ul>
      </figure>

      <figure className="chart">
        <figcaption>How few accounts hold it</figcaption>
        {([["The top 100", top100.xlm], ["The top 1,000", top1000.xlm], [`All ${(exposed.accounts / 1e6).toFixed(1)} million`, exposed.xlm]] as const).map(([name, n]) => (
          <div className="hbar" key={name}>
            <span>{name}</span>
            <span className="track"><i style={bar(n, exposed.xlm)} /></span>
            <span>{big(n)}, {pct(n, exposed.xlm)}</span>
          </div>
        ))}
      </figure>

      <details>
        <summary className="link">The numbers, and how they were made</summary>
        <div className="group" style={{ paddingTop: 14 }}>
          <div className="scrollx">
            <table className="table">
              <thead><tr><th>Group</th><th className="num">Accounts</th><th className="num">XLM</th></tr></thead>
              <tbody>
                {([["All accounts", all], ["No signature can move it, mostly the burn address", locked], ["Exposed: Ed25519 alone is enough", exposed], ["Exposed and silent since June 2022", silent], ["Exposed, top 100", top100], ["Exposed, top 1,000", top1000]] as const).map(([name, g]) => (
                  <tr key={name}><td>{name}</td><td className="num">{g.accounts.toLocaleString("en-US")}</td><td className="num">{g.xlm.toLocaleString("en-US")}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="small">
            A tool in the repository reads every account from the history archive that Stellar's validators publish, at ledger {index.ledger.toLocaleString("en-US")}, and checks the hash of each file. Run it yourself with <code className="mono">npm run exposure:index</code>. It downloads about 5 GB.
          </p>
          <p className="small">
            An account counts as exposed when its Ed25519 signers together can approve a payment. XLM inside contracts and claimable balances is not included. An account is silent if it wasn't the source of a transaction since Protocol 19 began recording that. Cold storage and accounts that only sign operations look silent too.
          </p>
        </div>
      </details>
    </section>
  );
}
