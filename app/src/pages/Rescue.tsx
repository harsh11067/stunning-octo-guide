import { GAPS, STAGES } from "@quantaswitch/sdk";
import { useEffect, useRef, useState } from "react";
import { Id, Status, TxLink } from "../console/ui.tsx";
import { d, short, xlm } from "../lib/config.ts";
import { meaning } from "../lib/errors.ts";
import { type Board, DRILL_DAY, type Defence, Heist, type HeistEvent } from "../lib/heist.ts";
import { EXAMPLE, type Inspection, inspect } from "../lib/inspect.ts";
import { run, useStore } from "../lib/store.ts";
import { Choice, Page, type PageProps, useLoad } from "./Page.tsx";

export default function Rescue({ look, scene, ready }: PageProps) {
  return (
    <Page
      title="They have your key. Not your money." look={look} ready={ready} view={["limits", 0.7]}
      lead="An account of the second version pays small amounts at once and makes big ones wait in the open. Whoever steals your key has to wait too, and you have a way to stop them."
    >
      <Drill onAlarm={() => scene.current?.trip()} onCalm={() => scene.current?.reset()} />
      <Ladder />
      <Inspect />
      <div className="cols">
        <section className="panel">
          <h2>What you can still lose</h2>
          <p>The instant budget. You choose it, per token and per day, and every key shares the same one. Whatever stays under it is gone before anybody can react, like cash in a pocket.</p>
          <p>And everything, if nobody looks. The waiting time only helps when someone is watching. The Sentinel does that: it reads every queue, writes to you, and can freeze the account if you gave it that right. It can never send your money anywhere but your haven.</p>
          <p><strong className="goldtext">Two-key mode</strong> closes both holes for a stolen Ed25519 key. That key alone then pays nothing at once, and money for an unknown address waits for a second key, however long that takes. The price: you sign twice for a new address, or trust it beforehand. With your ML-DSA key a thief still gets the budget, and could turn the mode off, which takes 14 days.</p>
        </section>
        <section className="panel">
          <h2>What stays with you</h2>
          <dl className="stages">
            <dt>Haven</dt><dd>A second account whose key you keep offline. In an emergency the money goes there and nowhere else. Changing the haven takes two weeks.</dd>
            <dt>Sheet</dt><dd>The printed break-glass words outrank everything. They work once and end any dispute.</dd>
            <dt>Record</dt><dd>You can file the theft on chain, signed by your own account, so that exchanges can check it. Your Ed25519 key alone can't file one, so a thief can't accuse you.</dd>
          </dl>
        </section>
      </div>
    </Page>
  );
}

type Stage = "idle" | "race" | "saved" | "lost";
/** The network needs a ledger or two after a deadline to act on it. */
const GRACE = 6_000;

function Drill({ onAlarm, onCalm }: { onAlarm(): void; onCalm(): void }) {
  const { busy } = useStore();
  const heist = useRef<Heist>(undefined);
  const [stage, setStage] = useState<Stage>("idle");
  const [events, setEvents] = useState<HeistEvent[]>([]);
  const [board, setBoard] = useState<Board>();
  const [now, setNow] = useState(Date.now());
  const [triedFrozen, setTriedFrozen] = useState(false);
  const [asleep, setAsleep] = useState(false);
  const [triedAlone, setTriedAlone] = useState(false);
  const [keys, setKeys] = useState<"one" | "two">("one");
  const [letters, setLetters] = useState<string[]>([]);
  const read = async () => setBoard(await heist.current!.board());

  useEffect(() => onCalm, []);
  useEffect(() => {
    if (stage !== "race") return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [stage]);

  const start = () => {
    onCalm();
    setEvents([]);
    setBoard(undefined);
    setTriedFrozen(false);
    setAsleep(false);
    setTriedAlone(false);
    setLetters([]);
    setStage("idle");
    void run("Getting a throwaway account", async () => {
      heist.current = await Heist.open((e) => setEvents((all) => [...all, e]), keys === "two");
      await read();
      await heist.current.rob();
      await read();
      setNow(Date.now());
      setStage("race");
      onAlarm();
    });
  };

  // Nobody touches anything from here on. The Sentinel looks every few seconds.
  useEffect(() => {
    if (stage !== "race" || !asleep) return;
    let on = true;
    void (async () => {
      while (on) {
        try {
          const all = await heist.current!.watch();
          const b = await heist.current!.board();
          if (on) (setLetters(all), setBoard(b));
        } catch {
          // The network hiccuped. It looks again in a moment.
        }
        await new Promise((r) => setTimeout(r, 2_500));
      }
    })();
    return () => void (on = false);
  }, [stage, asleep]);

  const item = board?.item;
  const frozen = board?.frozenUntil !== undefined && board.frozenUntil > now;
  const left = item ? Math.max(0, Math.ceil((item.leavesAt - now) / 1_000)) : 0;

  // The thief is back the moment the wait is over. A freeze sends them away
  // once, and then they wait for its end.
  const due = stage === "race" && !busy && item !== undefined && now > item.leavesAt + GRACE && (!frozen || !triedFrozen) && (frozen || !board?.frozenUntil || now > board.frozenUntil + GRACE);
  useEffect(() => {
    if (!due || !item) return;
    void run("The thief comes to collect", async () => {
      if (frozen) setTriedFrozen(true);
      const gone = await heist.current!.collect(item.id);
      await read();
      if (gone) setStage("lost");
      else if ((asleep || keys === "two") && !frozen) {
        setTriedAlone(keys === "two");
        setStage("saved");
        onCalm();
      }
    });
  }, [due]);

  const defend = (how: Defence) =>
    void run("Signing with your ML-DSA key", async () => {
      const h = heist.current!;
      await h.defend(how, item?.id);
      await read();
      if (how === "guardian") return;
      if (item && stage === "race") {
        await h.collect(item.id);
        await h.despair();
        await read();
      }
      setStage("saved");
      onCalm();
    });

  const kept = board ? board.account + board.waiting + board.haven : 0n;
  return (
    <section className="panel wide" data-testid="heist" data-stage={stage}>
      <h2>Lose your key on purpose</h2>
      <p>This builds an account with 1,000 test XLM on testnet, and then hands its Ed25519 key to a thief. You keep the ML-DSA key. Every move, theirs and yours, is a real transaction. A day of this account lasts {DRILL_DAY} seconds, so you have about a minute.</p>
      {board && <Flow board={board} />}
      {stage === "race" && item && (
        <div className="race">
          <p className="big-figure" role="timer" aria-label={`${left} seconds left`} data-testid="countdown">{left > 0 ? `0:${`${Math.min(left, 59)}`.padStart(2, "0")}` : "0:00"}</p>
          <p>
            {keys === "two" ? <>until the wait is over. The thief has asked for {xlm(board?.waiting ?? 0n)} XLM.</> : <>until {xlm(board?.waiting ?? 0n)} XLM leave.</>} On a real account you would have three days.
            {frozen && <span className="goldtext"> Frozen for {Math.ceil((board!.frozenUntil! - now) / 1_000)} more seconds. The payment still waits.</span>}
          </p>
        </div>
      )}
      <Status />
      {stage === "race" && asleep && (
        <div className="night" data-testid="night">
          <p><strong>You are asleep.</strong> Your Sentinel reads the queue every few seconds. It holds no key of yours. It may freeze the account, and it may send the money to your haven, and nowhere else.</p>
          <button type="button" className="btn line" onClick={() => setAsleep(false)}>Wake up</button>
        </div>
      )}
      {letters.length > 0 && (
        <ul className="letters" aria-label="Messages from the Sentinel" aria-live="polite">
          {letters.map((l) => <li key={l}>{l}</li>)}
        </ul>
      )}
      {stage === "race" && keys === "two" && <p className="note">Go ahead and do nothing. No Sentinel is running for this account, and nobody will call this off.</p>}
      {stage === "race" && !asleep && (
        <ul className="choices" aria-label="Your moves">
          <Move name="It wasn't me" gold busy={!!busy} onClick={() => defend("stop")}>Calls off everything, voids every signature made so far, and freezes the account for a day. One tap, one signature.</Move>
          <Move name="Call off this payment" busy={!!busy} onClick={() => defend("cancel")}>Only stops this one. The thief can queue another.</Move>
          <Move name="Ask a guardian" busy={!!busy || frozen || triedFrozen} onClick={() => defend("guardian")}>One guardian can freeze the account for a day, once a week. It buys time and nothing else.</Move>
          <Move name="Send it all to the haven" busy={!!busy} onClick={() => defend("haven")}>Moves everything to the account whose key the thief can't have.</Move>
          {keys === "one" && <Move name="Sleep through it" busy={!!busy} onClick={() => setAsleep(true)}>Do nothing at all, and let your Sentinel handle it.</Move>}
        </ul>
      )}
      {stage === "saved" && board && (
        <div className="note good" role="status">
          <p><strong>You kept {xlm(kept)} of 1,000 XLM.</strong> {keys === "two" && triedAlone ? "Nobody was watching and nobody said a word. The wait was over, and the money still didn't leave, because only one key wanted it to." : asleep ? "And you never woke up. The Sentinel froze the account, waited for you as long as it could, and then moved the money to your haven." : keys === "two" ? "The thief left with nothing." : "The thief left with the instant budget and came back for the rest in vain."}</p>
        </div>
      )}
      {stage === "lost" && <p className="note bad" role="status"><strong>The thief got away with it.</strong> {triedFrozen ? "The freeze ran out before anybody called the payment off." : "The wait was over and nobody had said a word."} A real account waits three days for this, and the Sentinel writes to you in the first minute.</p>}
      {events.length > 0 && (
        <ol className="steps log" aria-label="What happened" data-testid="events">
          {events.map((e) => (
            <li key={e.hash} className={e.who}>
              <span><b>{{ thief: "Thief", you: "You", setup: "Setup", sentinel: "Sentinel" }[e.who]}</b> {e.text}</span>
              <TxLink hash={e.hash} />
              {e.refusal && <small className="goldtext">Refused. {meaning(e.refusal)}</small>}
            </li>
          ))}
        </ol>
      )}
      <div className="row">
        {stage !== "race" && <Choice label="How is the account set up?" options={[["one", "As usual"], ["two", "Two keys for strangers"]]} value={keys} onChange={(k) => { setKeys(k); setEvents([]); setBoard(undefined); setStage("idle"); }} />}
        {stage !== "race" && <button type="button" className="btn gold" disabled={!!busy} onClick={start}>{events.length > 0 ? "Get robbed again" : "Hand over the key"}</button>}
        {stage === "saved" && board && board.account > 0n && <button type="button" className="btn line" disabled={!!busy} onClick={() => defend("haven")}>Move the rest to the haven</button>}
        {heist.current && events.length > 0 && <Id id={heist.current.hot.id} />}
      </div>
    </section>
  );
}

function Move({ name, gold, busy, onClick, children }: { name: string; gold?: boolean; busy: boolean; onClick(): void; children: string }) {
  return (
    <li>
      <button type="button" className={gold ? "btn gold" : "btn line"} disabled={busy} onClick={onClick}>{name}</button>
      <span>{children}</span>
    </li>
  );
}

const PLACES = [
  ["account", "s1", "In your account"],
  ["waiting", "s2", "Waiting to leave"],
  ["haven", "s3", "In your haven"],
  ["thief", "s4", "With the thief"],
] as const;

/** One bar for the whole sum: money only ever moves between its parts. */
function Flow({ board }: { board: Board }) {
  const total = PLACES.reduce((n, [k]) => n + board[k], 0n);
  return (
    <figure className="chart">
      <figcaption>Where the 1,000 XLM are</figcaption>
      <div className="stackbar flow" role="img" aria-label={PLACES.map(([k, , name]) => `${name}: ${xlm(board[k])} XLM`).join(", ")}>
        {PLACES.map(([k, s]) => <i key={k} className={board[k] > 0n ? s : `${s} none`} style={{ flexGrow: Number((board[k] * 1_000n) / total) }} />)}
      </div>
      <ul className="legend four">
        {PLACES.map(([k, s, name]) => <li key={k} data-testid={`at-${k}`}><i className={s} /><span>{name}<b>{xlm(board[k])}</b></span></li>)}
      </ul>
    </figure>
  );
}

const TIERS = [
  ["A session key", "Pays from the instant budget, up to its own cap", "Nothing", "Everyone below"],
  ["Your Ed25519 key", "Pays from the instant budget, queues payments, says stop", "Every bigger payment", "Your ML-DSA key"],
  ["Your ML-DSA key", "The same, and calls off what the key above started", "New haven 14 days, new guardians 7, bigger budget 3", "Your guardians"],
  ["Your guardians", "Call off what your keys started, freeze for a week, let a payment go early", "A new key for you, after the delay you chose", "Your veto, unless both sides keep fighting"],
  ["The printed sheet", "Gives you a new key and ends every dispute", "Nothing", "Nobody. It works once"],
] as const;

const POWERS = ["At once", "Only after waiting", "Who can stop it"];

function Ladder() {
  return (
    <section className="panel wide">
      <h2>Each key answers to a colder one</h2>
      <p>The easier a key is to steal, the less it can do that nobody can undo. If your key and your guardians keep overruling each other, the account can't know who is honest. So for 30 days the money can only go to the haven.</p>
      <div className="scrollx">
        <table className="table stack">
          <thead><tr><th>Who</th>{POWERS.map((p) => <th key={p}>{p}</th>)}</tr></thead>
          <tbody>{TIERS.map(([who, ...cells]) => <tr key={who}><th scope="row" className="goldtext">{who}</th>{cells.map((c, i) => <td key={i} data-label={POWERS[i]}>{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <p className="small">These are the account's own rules, checked by the contract on every signature. The times are for a real account, whose day has 24 hours.</p>
    </section>
  );
}

/** How far an account is from being out of a thief's reach, judged by its own contract. */
function Inspect() {
  const [text, setText] = useState(EXAMPLE);
  const [id, setId] = useState(EXAMPLE);
  const { value, error, loading, again } = useLoad(() => inspect(id), [id]);
  return (
    <section className="panel wide" data-testid="inspect">
      <h2>How safe is this account?</h2>
      <p>Each account works out its own stage, from what is set up on chain. Nobody can award it, and nobody can buy it.</p>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim() === id) again(); else setId(text.trim()); }}>
        <div className="field">
          <label htmlFor="vault">Account address</label>
          <input id="vault" className="in" placeholder="C…" autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div><button type="submit" className="btn line" disabled={loading}>Look at it</button></div>
      </form>
      <div aria-live="polite" className="group">
        {error && <p className="note bad">{error}</p>}
        {value && !error && <Findings v={value} />}
      </div>
    </section>
  );
}

function Findings({ v }: { v: Inspection }) {
  const { stage, missing } = v.stage;
  return (
    <>
      <ol className="stagebar" aria-label={`Stage ${stage} of 2`}>
        {STAGES.map((name, i) => <li key={name} className={i <= stage ? "lit" : ""} aria-current={i === stage ? "step" : undefined}><b>{i}</b>{name}</li>)}
      </ol>
      {missing.length > 0 && <p>To reach stage {stage + 1} it needs {missing.map((g) => GAPS[g]).join(", ")}.</p>}
      <dl className="facts">
        <dt>Can leave at once</dt><dd>{xlm(v.atOnce)} XLM</dd>
        <dt>Haven</dt><dd>{v.config.haven ? <Id id={v.config.haven} /> : "None"}</dd>
        <dt>Right now</dt><dd>{v.contested ? "Contested" : v.frozen ? "Frozen" : "Open"}</dd>
        <dt>Runs</dt><dd>{v.version}, {v.config.code.tag === "Pinned" ? "pinned" : "follows a registry"}</dd>
        <dt>Waiting to leave</dt>
        <dd>{v.queue.length === 0 ? "Nothing" : v.queue.map(({ item, left }) => <span key={`${item.id}`} style={{ display: "block" }}>{item.token === d.native_token ? `${xlm(item.amount)} XLM` : "A token"} to {short(item.to)}, {left > 0 ? `in ${left < 7_200 ? `${Math.ceil(left / 60)} minutes` : `${Math.ceil(left / 3_600)} hours`}` : "ready"}</span>)}</dd>
      </dl>
      {v.config.day_secs !== 86_400n && <p className="small">This one is from a demo: its day lasts {`${v.config.day_secs}`} seconds, so it can never reach the last stage.</p>}
    </>
  );
}
