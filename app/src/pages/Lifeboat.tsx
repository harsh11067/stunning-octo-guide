import { type FormEvent, useRef, useState } from "react";
import { Id, Status, TxLink } from "../console/ui.tsx";
import { walletAddress } from "../lib/account.ts";
import { d, span, xlm } from "../lib/config.ts";
import { meaning } from "../lib/errors.ts";
import { type Aboard, type Purse, type Told, Voyage, board, carry, leave, look as lookUp } from "../lib/lifeboat.ts";
import { run as start, useStore } from "../lib/store.ts";
import { Page, type PageProps } from "./Page.tsx";

const run = (label: string, action: () => Promise<unknown>, at = "boat") => start(label, action, at);

export default function Lifeboat({ look, scene, ready }: PageProps) {
  return (
    <Page
      title="A way out for the account you have" look={look} ready={ready} view={["stellar", 0.6]}
      lead="Millions of Stellar accounts have one Ed25519 key and can't add a safer one yet. The Lifeboat takes their money to a post-quantum account the moment Ed25519 breaks, even while the owner is asleep."
    >
      <Drill onAlarm={() => scene.current?.trip()} onCalm={() => scene.current?.reset()} />
      <Own />
      <div className="cols">
        <section className="panel">
          <h2>Who can move it, and where</h2>
          <dl className="stages">
            <dt>When</dt><dd>One of the two real canaries has tripped, or enough of your crew called distress. Before that the contract refuses everybody.</dd>
            <dt>Where</dt><dd>To the haven you named, and nowhere else. The contract has no admin, no upgrade and no pause.</dd>
            <dt>Who</dt><dd>Anyone. Watchtowers do it by themselves, and whoever is first may earn the small share you offer. It takes no key of yours.</dd>
            <dt>Crew</dt><dd>People you trust, for the day you lose your key or an attack is known that no canary caught. All they can cause is that your money moves to your own haven.</dd>
          </dl>
        </section>
        <section className="panel">
          <h2>What it can't do</h2>
          <p>Your Ed25519 key stays the master of your account. Whoever steals it, or is the very first to forge it and spends that on you, can empty the account before the boat leaves. The boat needs a warning first.</p>
          <p>Stellar plans post-quantum keys for ordinary accounts (CAP-72), but that is still a draft. Until it exists, the strong answer is to move into a contract account. This is for whoever hasn't moved yet.</p>
          <p className="small">An allowance on Stellar lasts half a year at most, so you board again every few months. A watchtower reminds you.</p>
        </section>
      </div>
    </Page>
  );
}

const PLACES = [
  ["owner", "s1", "In the old account"],
  ["haven", "s3", "In the haven"],
  ["reward", "s2", "Earned by the stranger"],
] as const;

function Drill({ onAlarm, onCalm }: { onAlarm(): void; onCalm(): void }) {
  const { busy } = useStore();
  const voyage = useRef<Voyage>(undefined);
  const [stage, setStage] = useState<"idle" | "calm" | "tripped" | "saved">("idle");
  const [told, setTold] = useState<Told[]>([]);
  const [purse, setPurse] = useState<Purse>();
  const read = async () => setPurse(await voyage.current!.purse());
  const act = (label: string, f: (v: Voyage) => Promise<void>, next?: typeof stage) =>
    void run(label, async () => {
      await f(voyage.current!);
      await read();
      if (next) setStage(next);
    }, "drill");
  const begin = () => {
    onCalm();
    setTold([]);
    setPurse(undefined);
    setStage("idle");
    void run("Getting test accounts", async () => {
      voyage.current = await Voyage.begin((t) => setTold((all) => [...all, t]));
      await read();
      setStage("calm");
    }, "drill");
  };
  return (
    <section className="panel wide" data-testid="voyage" data-stage={stage}>
      <h2>Break Ed25519 while someone sleeps</h2>
      <p>This makes an ordinary test account with 10,000 XLM that boards the Lifeboat and then does nothing at all. You are a passing stranger. Every step is a real transaction on testnet.</p>
      {purse && (
        <figure className="chart">
          <figcaption>Where the 10,000 XLM are</figcaption>
          <div className="stackbar flow" role="img" aria-label={PLACES.map(([k, , name]) => `${name}: ${xlm(purse[k])} XLM`).join(", ")}>
            {PLACES.map(([k, s]) => <i key={k} className={purse[k] > 0n ? s : `${s} none`} style={{ flexGrow: Number(purse[k] / 1_000_000n) }} />)}
          </div>
          <ul className="legend four">
            {PLACES.map(([k, s, name]) => <li key={k} data-testid={`in-${k}`}><i className={s} /><span>{name}<b>{xlm(purse[k])}</b></span></li>)}
          </ul>
        </figure>
      )}
      <Status at="drill" />
      {stage === "calm" && (
        <ul className="choices" aria-label="Your moves">
          <li><button type="button" className="btn line" disabled={!!busy} onClick={() => act("Trying", (v) => v.tooEarly())}>Try to move it now</button><span>Nothing is wrong yet, so the contract should refuse you.</span></li>
          <li><button type="button" className="btn gold" disabled={!!busy} onClick={() => act("Breaking it", (v) => v.breakIt().then(onAlarm), "tripped")}>Break Ed25519</button><span>Trips a canary marked SIMULATION. Nobody can do this to the real ones.</span></li>
        </ul>
      )}
      {stage === "tripped" && (
        <ul className="choices" aria-label="Your moves">
          <li><button type="button" className="btn gold" disabled={!!busy} onClick={() => act("Rowing", (v) => v.rescue().then(onCalm), "saved")}>Carry it to the haven</button><span>You have no key of the owner's, and they are asleep. A watchtower does the same by itself.</span></li>
        </ul>
      )}
      {stage === "saved" && purse && <p className="note good" role="status"><strong>{xlm(purse.haven)} XLM are safe,</strong> behind a key that no quantum computer is known to break. The owner signed once, before any of this.</p>}
      {told.length > 0 && (
        <ol className="steps log" aria-label="What happened">
          {told.map((t) => <li key={t.hash}><span>{t.text}</span><TxLink hash={t.hash} />{t.refusal && <small className="goldtext">Refused. {meaning(t.refusal)}</small>}</li>)}
        </ol>
      )}
      {(stage === "idle" || stage === "saved") && <div className="row"><button type="button" className="btn gold" disabled={!!busy} onClick={begin}>{stage === "saved" ? "Once more" : "Put someone to sleep"}</button></div>}
    </section>
  );
}

const lines = (s: string) => s.split(/[\s,]+/).filter(Boolean);

function Own() {
  const { busy, meta } = useStore();
  const [owner, setOwner] = useState("");
  const [seen, setSeen] = useState<Aboard>();
  const [haven, setHaven] = useState(meta.account ?? "");
  const [crew, setCrew] = useState("");
  const [needed, setNeeded] = useState(1);
  const [reward, setReward] = useState(10);
  const [hash, setHash] = useState<string>();
  const people = lines(crew);
  const read = async (id: string) => setSeen(await lookUp(id.trim()));
  const signed = (label: string, f: () => Promise<string>) => void run(label, async () => { setHash(await f()); await read(owner); });
  const find = (e: FormEvent) => { e.preventDefault(); setHash(undefined); void run("Looking for a lifeboat", () => read(owner)); };
  const wallet = () => void run("Answer your wallet's window", async () => { const a = await walletAddress(); setOwner(a); setHash(undefined); await read(a); });
  const b = seen?.boat;
  return (
    <section className="panel wide" data-testid="own">
      <h2>Your own account</h2>
      <p>Look up any G address, or board with yours. Your wallet signs once, and your money stays where it is.</p>
      <form onSubmit={find}>
        <div className="field">
          <label htmlFor="boat-owner">Account address</label>
          <input id="boat-owner" className="in" placeholder="G…" autoComplete="off" spellCheck={false} value={owner} onChange={(e) => { setOwner(e.target.value); setSeen(undefined); }} />
        </div>
        <div className="row">
          <button type="submit" className="btn line" disabled={!!busy || !owner.trim()}>Look it up</button>
          <button type="button" className="link small" disabled={!!busy} onClick={wallet}>Take it from my wallet</button>
        </div>
      </form>
      {seen && b && (
        <div className="group" data-testid="aboard">
          <p className={seen.alarm?.tag === "Calm" && seen.left > 0 ? "note good" : "note bad"} role="status">
            {seen.left <= 0 ? "The lifeboat has run out. Board again, or nobody can save this account."
              : seen.alarm?.tag === "Calm" ? `Aboard for another ${span(seen.left)}. Nothing is wrong.`
              : seen.alarm?.tag === "Distress" ? "The crew called distress. Anyone may move the money to the haven now."
              : "A canary has tripped. Anyone may move the money to the haven now."}
          </p>
          <dl className="facts">
            <dt>Haven</dt><dd><Id id={b.plan.haven} /></dd>
            <dt>Would be saved now</dt><dd>{seen.cargo.length === 0 ? "Nothing" : seen.cargo.map((l) => (l.token === d.native_token ? `${xlm(l.amount)} XLM` : "Another token")).join(", ")}</dd>
            <dt>Crew</dt><dd>{b.plan.crew.length === 0 ? "None" : `${b.plan.crew_needed} of ${b.plan.crew.length} must call distress`}</dd>
            <dt>Share for the rescuer</dt><dd>{b.plan.reward_bps / 100}%</dd>
          </dl>
          <div className="row">
            {seen.alarm?.tag !== "Calm" && seen.cargo.length > 0 && <button type="button" className="btn gold" disabled={!!busy} onClick={() => signed("Carrying it over", () => carry(seen))}>Carry it to the haven</button>}
            <button type="button" className="btn line" disabled={!!busy} onClick={() => signed("Approve it in your wallet", () => leave(seen.owner))}>Leave the boat</button>
          </div>
        </div>
      )}
      {seen && (
        <form className="group" onSubmit={(e) => { e.preventDefault(); signed("Approve it in your wallet", () => board(seen.owner, { haven: haven.trim(), crew: people, crewNeeded: people.length === 0 ? 0 : Math.min(needed, people.length), rewardBps: reward })); }}>
          <h3>{b ? "Change the plan, or renew it" : "This account has no lifeboat"}</h3>
          <div className="field">
            <label htmlFor="boat-haven">Haven</label>
            <input id="boat-haven" className="in" placeholder="C…" autoComplete="off" spellCheck={false} value={haven} onChange={(e) => setHaven(e.target.value)} aria-describedby="boat-haven-hint" />
            <span id="boat-haven-hint" className="small">A contract account with a post-quantum key, such as the one you make under <a href="#/account">My account</a>. The money goes there and nowhere else, so check it twice.</span>
          </div>
          <div className="field">
            <label htmlFor="boat-crew">Crew, if you want one</label>
            <textarea id="boat-crew" className="in" rows={2} placeholder="G… addresses of people you trust, up to ten" autoComplete="off" spellCheck={false} value={crew} onChange={(e) => setCrew(e.target.value)} />
          </div>
          {people.length > 1 && (
            <div className="field">
              <label htmlFor="boat-needed">How many of them must agree</label>
              <input id="boat-needed" className="in" type="number" min={1} max={people.length} value={Math.min(needed, people.length)} onChange={(e) => setNeeded(Math.max(1, Number(e.target.value)))} />
            </div>
          )}
          <div className="field">
            <label htmlFor="boat-reward">Share for whoever saves you: {reward / 100}%</label>
            <input id="boat-reward" className="range" type="range" min={0} max={100} step={5} value={reward} onChange={(e) => setReward(Number(e.target.value))} />
            <span className="small">Only paid after a canary trips, so that nobody earns by raising a false alarm.</span>
          </div>
          <div><button type="submit" className="btn solid" disabled={!!busy || !haven.trim()}>{b ? "Sign the new plan" : "Board with my wallet"}</button></div>
        </form>
      )}
      <Status at="boat" />
      {hash && !busy && <p className="note good" role="status">Done. <TxLink hash={hash} /></p>}
    </section>
  );
}
