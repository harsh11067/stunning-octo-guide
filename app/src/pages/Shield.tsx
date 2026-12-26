import { FRIEND, type Step, TWIN, incident } from "@quantaswitch/lab";
import { DANGERS, commonEnds } from "@quantaswitch/sdk";
import { useState } from "react";
import { Id, Status, TxLink } from "../console/ui.tsx";
import { meaning } from "../lib/errors.ts";
import { Handoff } from "../lib/lab.ts";
import { run, useStore } from "../lib/store.ts";
import { Choice, Copy, Page, type PageProps } from "./Page.tsx";

const RULES = [
  ["Known addresses", "Money leaves at once only to addresses you have paid before. A first payment waits a day in public, however small, and the Ed25519 key alone can't make one at all.", "coincheck"],
  ["Results, not calls", "To use another contract you sign what may leave and what must arrive. The account compares its real balances afterwards and undoes everything if they are wrong.", "redpill"],
  ["No allowances", "No key can sign an approval. Through the queue only trusted addresses get one, for a week at most.", "drainer"],
  ["A second reader", "For anything dangerous, a separate program on another device has to decode the request itself and sign too.", "bybit"],
  ["The breaker", "When much of a day's budget leaves, or many payments in an hour, the account freezes itself. No server has to be awake for that.", "binance"],
  ["A soft landing", "If someone talks your guardians into a new key, the money goes to your haven first. The new key can't loosen anything for 30 days.", "ronin"],
  ["Mandates and traps", "An agent gets a key for one purpose, with small limits. Beside it lies a key that nobody should use. Whoever does ends all hot keys.", "agent"],
] as const;

export default function Shield({ look, ready }: PageProps) {
  return (
    <Page
      title="What may your signature mean?" look={look} ready={ready} view={["phases", 0.5]}
      lead="A post-quantum signature proves who signed. It doesn't prove that they knew what they signed. The shield of version 3 is a set of rules in the account itself, and no signature lifts them."
    >
      <section className="panel wide">
        <h2>Seven rules, checked by the contract</h2>
        <dl className="stages rules">
          {RULES.map(([name, text, id]) => (
            <div key={name} style={{ display: "contents" }}><dt>{name}</dt><dd>{text} <a href={`#/lab/${id}`}>See the replay of {incident(id).name}</a></dd></div>
          ))}
        </dl>
        <p className="small">You turn the shield on with one signature, and it counts at once. Loosening it takes two weeks in public.</p>
      </section>
      <Verifier />
      <Twins />
      <div className="cols">
        <section className="panel">
          <h2>Why a second program</h2>
          <p>In February 2025 the signers of Bybit saw a routine transfer on their screens, while their hardware wallets signed something else. If this web page were hacked, it could lie to you in the same way.</p>
          <p>qs-verify shares no code with the app. It decodes each request with two decoders that have to agree, and asks two network operators, who have to agree too. If anything differs, it doesn't sign.</p>
          <p className="small">It only helps on another device. Someone who confirms without reading is still fooled.</p>
        </section>
        <section className="panel">
          <h2>What it asks you about</h2>
          <dl className="facts">{DANGERS.map((x) => <div key={x.flag} style={{ display: "contents" }}><dt>{x.name}</dt><dd>{x.why}</dd></div>)}</dl>
          <p className="small">The account works out the same list by itself. If the verifier has overlooked one, the account refuses.</p>
        </section>
      </div>
    </Page>
  );
}

const SETUP = `git clone https://github.com/harsh11067/stunning-octo-guide quantaswitch
cd quantaswitch && cargo build --release -p qs-verify
./target/release/qs-verify keygen`;
const AT = "handoff";

function Verifier() {
  const { busy } = useStore();
  const [key, setKey] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const [h, setH] = useState<Handoff>();
  const [honest, setHonest] = useState<"honest" | "lying">("lying");
  const [request, setRequest] = useState("");
  const [answer, setAnswer] = useState("");
  const add = (s: Step) => setSteps((all) => [...all, s]);

  const open = () => {
    setSteps([]);
    setRequest("");
    void run("Building the account. Its seven days of waiting take about a minute and a half", async () => setH(await Handoff.open(key, add)), AT);
  };
  const sign = () => {
    setAnswer("");
    void run("Signing with the owner's ML-DSA key", async () => setRequest(await h!.request(honest === "lying")), AT);
  };
  const alone = () =>
    void run("Sending it without the verifier", async () => {
      const r = await h!.alone();
      add({ who: "owner", what: "Sent with the owner's signature only", result: "refused", error: r.error, tx: r.hash });
    }, AT);
  const together = () =>
    void run("Sending it with both signatures", async () => {
      add({ who: "verifier", what: "Read the request, agreed and signed. The payment is in the queue", result: "done", tx: await h!.together(answer) });
      setRequest("");
      setAnswer("");
    }, AT);

  return (
    <section className="panel wide" data-testid="handoff">
      <h2>Let this page lie to you</h2>
      <p>This builds a real account on testnet that wants a second reader, and then this page plays the hacked one. You need another terminal, best on another computer, with Rust.</p>
      <ol className="plainlist">
        <li>
          <h3>Make the verifier's key</h3>
          <pre className="code">{SETUP}</pre>
        </li>
        <li>
          <h3>Tell the account about it</h3>
          <form onSubmit={(e) => { e.preventDefault(); open(); }}>
            <div className="field">
              <label htmlFor="verifier-key">What keygen has printed</label>
              <input id="verifier-key" className="in mono" placeholder="64 characters, 0 to 9 and a to f" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} />
            </div>
            <div><button type="submit" className="btn gold" disabled={!!busy || !key.trim()}>{h ? "Build another account" : "Build the account"}</button></div>
          </form>
        </li>
        {h && (
          <li>
            <h3>Sign a payment</h3>
            <div className="screen">
              <span className="small">This page says</span>
              <p className="quote">Pay 50 XLM to Alice, <span className="mono">{h.alice.slice(0, 6)}…{h.alice.slice(-6)}</span></p>
            </div>
            <Choice label="Is this page honest?" options={[["lying", "Let it lie"], ["honest", "Let it be honest"]]} value={honest} onChange={(v) => { setHonest(v); setRequest(""); }} />
            <div><button type="button" className="btn solid" disabled={!!busy} onClick={sign}>Sign as the owner</button></div>
          </li>
        )}
        {request && (
          <li>
            <h3>Ask the verifier</h3>
            <p>Run the command, paste the request, then press Enter and Ctrl+D. It tells you what the request does, and asks.</p>
            <pre className="code">./target/release/qs-verify sign</pre>
            <textarea className="code wrap" readOnly rows={3} aria-label="The request" data-testid="request" value={request} />
            <div className="row"><Copy text={request}>Copy the request</Copy><button type="button" className="btn line small" disabled={!!busy} onClick={alone}>Send it without asking</button></div>
            <div className="field">
              <label htmlFor="answer">The long line it printed, if you agreed</label>
              <textarea id="answer" className="code wrap" rows={3} spellCheck={false} value={answer} onChange={(e) => setAnswer(e.target.value)} />
            </div>
            <div><button type="button" className="btn solid" disabled={!!busy || !answer.trim()} onClick={together}>Send it with both signatures</button></div>
          </li>
        )}
      </ol>
      <Status at={AT} />
      {steps.length > 0 && (
        <ol className="steps log" aria-label="What happened">
          {steps.map((s, i) => (
            <li key={s.tx ?? i} className={s.who}>
              <span><b>{s.who === "verifier" ? "Verifier" : "Owner"}</b> {s.what}</span>
              {s.tx && <TxLink hash={s.tx} />}
              {s.error && <small className="goldtext">Refused. {meaning(s.error)}</small>}
            </li>
          ))}
        </ol>
      )}
      {h && <Id id={h.account} />}
    </section>
  );
}

function Twins() {
  const [shown, setShown] = useState(false);
  const { front, back } = commonEnds(FRIEND, TWIN);
  const mark = (a: string) =>
    shown ? <><b>{a.slice(0, front)}</b><i>{a.slice(front, -back)}</i><b>{a.slice(-back)}</b></> : <><b>{a.slice(0, front)}</b>…<b>{a.slice(-back)}</b></>;
  return (
    <section className="panel wide">
      <h2>Which one is your friend?</h2>
      <p>People compare both ends of an address, so thieves compute addresses with the same ends and slip them into your history. This pair took six seconds to find.</p>
      <ul className="twins">
        {[FRIEND, TWIN].map((a) => <li key={a} className="mono">{mark(a)}</li>)}
      </ul>
      <div className="row">
        <button type="button" className="btn line" aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? "Show them the way wallets do" : "Show all of it"}</button>
        <span className="small">The account doesn't compare ends. It knows whom it has paid, and the verifier names the address that is being imitated.</span>
      </div>
    </section>
  );
}
