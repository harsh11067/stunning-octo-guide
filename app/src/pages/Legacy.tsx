import type { DormancyPlan } from "@quantaswitch/sdk";
import { useEffect, useState } from "react";
import { Id, Status, TxLink } from "../console/ui.tsx";
import { walletAddress } from "../lib/account.ts";
import { parseXlm, short, xlm } from "../lib/config.ts";
import { REHEARSAL, type Will, open, rehearse, sign, submit, write } from "../lib/legacy.ts";
import { run as start, useStore } from "../lib/store.ts";
import { Choice, Copy } from "./Page.tsx";

const run = (label: string, action: () => Promise<unknown>) => start(label, action, "legacy");
const PERIODS = [["180", "6 months"], ["365", "1 year"], ["730", "2 years"]] as const;
const money = (m: { asset: string; amount: string }) => `${xlm(parseXlm(m.amount) ?? 0n)} ${m.asset}`;

/** For ordinary accounts: money that finds its way if the owner never returns. */
export function Legacy() {
  const [side, setSide] = useState<"write" | "open">("write");
  const [text, setText] = useState("");
  const [turn, setTurn] = useState(0);
  return (
    <section className="panel wide" data-testid="legacy">
      <h2>If you never come back</h2>
      <p>This works for the account you have today, a normal G address. You sign one payment now that Stellar accepts only after your account has been silent for a year. Give it to anyone. If you do anything at all before that, it is worthless.</p>
      <Choice label="What do you want to do?" options={[["write", "Leave a plan"], ["open", "I was given one"]]} value={side} onChange={setSide} />
      {side === "write" ? <Write /> : <Open key={turn} text={text} setText={setText} />}
      <div className="row">
        <Rehearse onPlan={(t) => { setText(t); setSide("open"); setTurn(turn + 1); }} />
        <span className="small">Makes a test owner who falls silent for {REHEARSAL} seconds.</span>
      </div>
      <Status at="legacy" />
      <p className="small">It doesn't protect you from a thief: whoever has your key needs no plan. Amounts are fixed when you sign, so sign a new one now and then. Only transactions your account sends itself count as a sign of life. Receiving money or approving something that another account sends does not. The rule is part of Stellar itself (CAP-21), not of our contracts.</p>
    </section>
  );
}

function Rehearse({ onPlan }: { onPlan(text: string): void }) {
  const { busy } = useStore();
  const begin = async () => {
    let plan = "";
    // Only then, because the plan is read in an action of its own.
    if (await run("Getting test accounts", async () => (plan = await rehearse()))) onPlan(plan);
  };
  return <button type="button" className="btn gold" disabled={!!busy} onClick={() => void begin()}>Try it in a minute</button>;
}

function Write() {
  const { busy } = useStore();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [days, setDays] = useState<"180" | "365" | "730">("365");
  const [plan, setPlan] = useState<DormancyPlan>();
  const [signed, setSigned] = useState<string>();
  const change = <T,>(f: (v: T) => void) => (v: T) => { f(v); setPlan(undefined); setSigned(undefined); };
  return (
    <form className="group" onSubmit={(e) => { e.preventDefault(); setSigned(undefined); void run("Reading both accounts", async () => setPlan(await write(from.trim(), to.trim(), Number(days)))); }}>
      <div className="field">
        <label htmlFor="legacy-from">Your account</label>
        <input id="legacy-from" className="in" placeholder="G…" autoComplete="off" spellCheck={false} value={from} onChange={(e) => change(setFrom)(e.target.value)} />
        <div><button type="button" className="link small" disabled={!!busy} onClick={() => void run("Answer your wallet's window", async () => change(setFrom)(await walletAddress()))}>Take it from my wallet</button></div>
      </div>
      <div className="field">
        <label htmlFor="legacy-to">Who should get it</label>
        <input id="legacy-to" className="in" placeholder="G…" autoComplete="off" spellCheck={false} value={to} onChange={(e) => change(setTo)(e.target.value)} />
      </div>
      <Choice label="After how much silence" options={PERIODS} value={days} onChange={change(setDays)} />
      <div><button type="submit" className="btn line" disabled={!!busy || !from.trim() || !to.trim()}>Write the plan</button></div>
      {plan && (
        <div className="group">
          <ul className="steps">
            {plan.moves.map((m) => <li key={m.asset}><span>To {short(plan.to)}</span><span className="num">{money(m)}</span></li>)}
          </ul>
          <p className="small">Stays behind: {plan.leaves.join(", ")}.{plan.needs.length > 0 && ` The receiver needs a trustline for ${plan.needs.map((n) => n.split(":")[0]).join(", ")}, or nothing moves at all.`}</p>
          {signed ? (
            <div className="field">
              <span>Your signed plan. Keep a copy with the person it is for.</span>
              <pre className="code wrap" tabIndex={0}>{signed}</pre>
              <div><Copy text={signed}>Copy the plan</Copy></div>
            </div>
          ) : (
            <div><button type="button" className="btn solid" disabled={!!busy} onClick={() => void run("Approve this in your wallet", async () => setSigned(await sign(plan)))}>Sign with my wallet</button></div>
          )}
        </div>
      )}
    </form>
  );
}

function Open({ text, setText }: { text: string; setText(t: string): void }) {
  const { busy } = useStore();
  const [will, setWill] = useState<Will>();
  const [hash, setHash] = useState<string>();
  const [now, setNow] = useState(Date.now());
  const read = () => run("Reading the plan", async () => { setHash(undefined); setNow(Date.now()); setWill(await open(text)); });
  useEffect(() => void (text && read()), []);
  useEffect(() => {
    if (will?.state !== "waiting") return;
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [will]);
  const left = will?.opens ? Math.max(0, Math.ceil((will.opens - now) / 1_000)) : 0;
  const days = left / 86_400;
  return (
    <form className="group" onSubmit={(e) => { e.preventDefault(); void read(); }}>
      <div className="field">
        <label htmlFor="legacy-plan">The plan you were given</label>
        <textarea id="legacy-plan" className="in" rows={4} autoComplete="off" spellCheck={false} value={text} onChange={(e) => { setText(e.target.value); setWill(undefined); setHash(undefined); }} />
      </div>
      <div><button type="submit" className="btn line" disabled={!!busy || !text.trim()}>Read it</button></div>
      {will && (
        <div className="group" data-testid="will" data-state={hash ? "paid" : will.state}>
          <dl className="facts">
            <dt>From</dt><dd><Id id={will.from} /></dd>
            <dt>To</dt><dd><Id id={will.to} /></dd>
            <dt>Moves</dt><dd>{will.moves.map(money).join(", ")}</dd>
          </dl>
          {hash ? <p className="note good" role="status">The money moved. <TxLink hash={hash} /></p>
            : will.state === "void" ? <p className="note bad">Void. The owner has used the account since signing this.</p>
            : will.state === "gone" ? <p className="note bad">The owner's account no longer exists.</p>
            : (
              <>
                <p className="note">{left > 0 ? `Stellar will accept it in ${days >= 2 ? `${Math.ceil(days)} days` : `${left} seconds`}, if the owner stays silent.` : "The owner has been silent long enough."}</p>
                <div className="row">
                  <button type="button" className="btn solid" disabled={!!busy} onClick={() => void run("Handing it to Stellar", async () => setHash(await submit(will)))}>{left > 0 ? "Try it too early" : "Send it"}</button>
                </div>
              </>
            )}
        </div>
      )}
    </form>
  );
}
