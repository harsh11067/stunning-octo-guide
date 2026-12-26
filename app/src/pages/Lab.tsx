import { INCIDENTS, type Incident, type LaneResult, NEEDS_VERIFIER, type SideName, type Step, runSide } from "@quantaswitch/lab";
import { useEffect, useRef, useState } from "react";
import proof from "../../../proof.json";
import { Id, Status, TxLink } from "../console/ui.tsx";
import { friendly, meaning } from "../lib/errors.ts";
import { NET } from "../lib/lab.ts";
import { run, useStore } from "../lib/store.ts";
import { Page, type PageProps } from "./Page.tsx";

const { total, replays, stake_each, ran_at } = proof.lab;
const RECORDED = replays as unknown as Record<string, Record<SideName, LaneResult>>;
const n = (x: number) => x.toLocaleString("en-US");
/** "2026-10" as people write it. */
const when = (w?: string) => (/^\d{4}-\d{2}$/.test(w ?? "") ? new Date(`${w}-01T00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) : w);
const NAMES: Record<Step["who"], string> = { thief: "Thief", owner: "Owner", guardians: "Friends", anyone: "Anyone", agent: "Agent", verifier: "Verifier", watchtower: "Tower" };

export default function Lab({ look, scene, ready, param }: PageProps) {
  const chosen = INCIDENTS.find((i) => i.id === param) ?? INCIDENTS.find((i) => i.id === "bybit")!;
  const date = new Date(ran_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  return (
    <Page
      title="Real thefts, run again" look={look} ready={ready} view={["race", 0.6]}
      lead={`Most stolen money left with a valid signature. We rebuilt ${total.replays - 1} attacks from the news on testnet, and Q-Day, and ran each one twice: against an account with nothing special, and against one with the shield of version 3.`}
    >
      <section className="panel wide" aria-label="Totals">
        <div className="versus">
          <Total name="Without the shield" lost={total.lost_baseline} bad />
          <Total name="With it" lost={total.lost_shielded} />
        </div>
        <p className="small">Stolen, of {n(total.at_stake)} test XLM on each side, on {date}. The attacks are rebuilt in miniature: the mechanism is the real one, the sums aren't. Some of the accounts “without the shield” are ordinary ones, others are ours with version 3 turned off, which already lose less.</p>
      </section>
      <div className="lab">
        <nav className="panel cases" aria-label="Replays">
          {INCIDENTS.map((i) => <Case key={i.id} i={i} on={i === chosen} />)}
        </nav>
        <Replay key={chosen.id} i={chosen} onAlarm={() => scene.current?.trip()} onCalm={() => scene.current?.reset()} />
      </div>
      <div className="cols">
        <section className="panel">
          <h2>What isn't zero</h2>
          <p>Two replays end with a loss, and we left them in. A hijacked service can pay an address that is known already until the account freezes itself. And a planted key has to work once, or no thief would fall for it.</p>
          <p>Each replay also says what its rule doesn't solve.</p>
        </section>
        <section className="panel">
          <h2>Run all of them</h2>
          <p>It takes about four minutes and needs no secrets. The script also builds the verifier, which a browser can't run. Afterwards the second command checks every transaction.</p>
          <pre className="code">npm run lab{"\n"}npm run verify</pre>
        </section>
      </div>
    </Page>
  );
}

function Total({ name, lost, bad }: { name: string; lost: number; bad?: boolean }) {
  return (
    <div>
      <p className={bad ? "big-figure bad" : "big-figure"}>{n(lost)}</p>
      <div className="track" aria-hidden="true"><i className={bad ? "bad" : ""} style={{ width: `${Math.max(0.6, (lost / total.at_stake) * 100)}%` }} /></div>
      <p><strong>{name}</strong></p>
    </div>
  );
}

function Case({ i, on }: { i: Incident; on: boolean }) {
  const r = RECORDED[i.id];
  return (
    <a href={`#/lab/${i.id}`} aria-current={on ? "true" : undefined}>
      <b>{i.name}</b>
      <span>{when(i.when) ?? "Not yet"}</span>
      {r && <span className="score"><i>{n(r.baseline.lost)}</i> <em aria-label="with the shield">{n(r.shielded.lost)}</em></span>}
    </a>
  );
}

type Live = Partial<Record<SideName, { steps: Step[]; lost?: number; account?: string; error?: string }>>;

function Replay({ i, onAlarm, onCalm }: { i: Incident; onAlarm(): void; onCalm(): void }) {
  const { busy } = useStore();
  const [live, setLive] = useState<Live>();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      onCalm();
    };
  }, []);
  const recorded = RECORDED[i.id];
  const possible = !NEEDS_VERIFIER.includes(i.id);

  const again = () => {
    setLive({ baseline: { steps: [] }, shielded: { steps: [] } });
    onAlarm();
    void run("Running the attack on two new accounts. This takes up to two minutes", async () => {
      const update = (side: SideName, change: (s: NonNullable<Live[SideName]>) => NonNullable<Live[SideName]>) => here.current && setLive((l) => ({ ...l, [side]: change(l?.[side] ?? { steps: [] }) }));
      await Promise.all(
        (["baseline", "shielded"] as const).map((side) =>
          runSide(i.id, side, NET, (s) => update(side, (l) => ({ ...l, steps: [...l.steps, s] }))).then(
            (r) => update(side, () => r),
            (e: unknown) => update(side, (l) => ({ ...l, error: friendly(e) })),
          ),
        ),
      );
      onCalm();
    }, i.id);
  };

  const shown: Live = live ?? recorded ?? {};
  return (
    <section className="panel replay" data-testid="replay" aria-labelledby="replay-name">
      <header>
        <h2 id="replay-name">{i.name}</h2>
        <p className="goldtext">{i.when ? `${when(i.when)}. ` : ""}{i.loss}</p>
      </header>
      <p>{i.how} <span className="small">{i.sources.map((s, k) => <span key={s.url}>{k > 0 && ", "}<a href={s.url} target="_blank" rel="noreferrer">{s.name}</a></span>)}</span></p>
      <p><strong>The replay.</strong> {i.replay}</p>
      <div className="row">
        {possible ? (
          <button type="button" className="btn gold" disabled={!!busy} onClick={again}>{live ? "Run it once more" : "Run it now"}</button>
        ) : (
          <a className="btn gold" href="#/shield">Try this one by hand</a>
        )}
        <span className="small">{possible ? (live ? "These are your own accounts, made just now." : "Below is the recorded run. Yours will use new accounts.") : "It needs qs-verify, a separate program. The Shield page walks you through it."}</span>
      </div>
      <Status at={i.id} />
      <div className="sides">
        <Side title={i.baseline} side={shown.baseline} bad />
        <Side title="With the shield" side={shown.shielded} />
      </div>
      <dl className="stages">
        <dt>What stops it</dt><dd>{i.defense}</dd>
        <dt>What it doesn't solve</dt><dd>{i.still}</dd>
      </dl>
    </section>
  );
}

function Side({ title, side, bad }: { title: string; side: Live[SideName]; bad?: boolean }) {
  return (
    <div data-testid={bad ? "side-baseline" : "side-shielded"}>
      <h3>{title}</h3>
      <p className={bad ? "lost bad" : "lost"} aria-live="polite">
        {side?.lost === undefined ? <span className="small">{side?.error ? "It stopped" : "Running"}</span> : <><b>{n(side.lost)}</b> of {n(stake_each)} XLM stolen</>}
      </p>
      <ol className="steps log">
        {side?.steps.map((s, k) => (
          <li key={s.tx ?? k} className={s.who}>
            <span><b>{NAMES[s.who]}</b> {s.what}</span>
            {s.tx && <TxLink hash={s.tx}><span aria-label="See transaction">↗</span></TxLink>}
            {s.error && <small className="goldtext">Refused. {meaning(s.error)}</small>}
          </li>
        ))}
      </ol>
      {side?.error && <p className="note bad">{side.error}</p>}
      {side?.account && <Id id={side.account} />}
    </div>
  );
}
