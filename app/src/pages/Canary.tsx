import { useEffect, useState } from "react";
import { Id, Status, TxLink } from "../console/ui.tsx";
import { type CanaryState, type Curve, type Drill, REAL, addToBounty, drill, forgeCanary, readCanary } from "../lib/canary.ts";
import { XLM, xlm } from "../lib/config.ts";
import { meaning } from "../lib/errors.ts";
import { run, useStore } from "../lib/store.ts";
import { Choice, Page, type PageProps, useLoad } from "./Page.tsx";

const CURVES = ["Ed25519", "P-256"] as const;
const USED: Record<Curve, string> = { "Ed25519": "Signs every classic Stellar account.", "P-256": "Signs in passkeys, phones and hardware keys." };

export default function Canary({ look, scene, ready }: PageProps) {
  const { value, error, again } = useLoad(() => Promise.all(CURVES.map((c) => readCanary(REAL[c].id))), [], 30_000);
  const anyTripped = value?.some((c) => c.tripped);
  useEffect(() => {
    if (anyTripped) scene.current?.trip();
    else scene.current?.reset();
    return () => scene.current?.reset();
  }, [anyTripped, ready]);
  return (
    <Page
      title="Two alarms nobody holds the key to" look={look} ready={ready} view={["canary", 0.3]}
      lead="Each canary is a bounty locked behind a public key whose secret was never known to anyone. Only someone who broke the curve can take it, and taking it warns every account that watches."
    >
      {error && <p className="panel note bad" role="alert">{error}</p>}
      <div className="cols">
        {CURVES.map((curve, i) => <One key={curve} curve={curve} state={value?.[i]} again={again} />)}
      </div>
      <Practice onTrip={() => scene.current?.trip()} onReset={() => scene.current?.reset()} />
      <section className="panel wide">
        <h2>What it can't tell you</h2>
        <p>A canary proves a break in public. Someone who breaks Ed25519 in secret can leave the bounty alone and go after accounts instead. That is why an armed account also has a daily limit, a date on which Ed25519 retires by itself, and a panic switch. None of them needs the canary.</p>
        <p>There is no owner. Nobody can empty a canary, silence it or trip it by decree, and that includes us. If an account can't read one of its canaries, it treats it as tripped.</p>
      </section>
    </Page>
  );
}

function One({ curve, state, again }: { curve: Curve; state?: CanaryState; again(): void }) {
  const { busy } = useStore();
  const real = REAL[curve];
  const [derived, setDerived] = useState<string>();
  const [tried, setTried] = useState<{ hash: string; refusal: string }>();
  const [added, setAdded] = useState<string>();
  const matches = derived !== undefined && derived === state?.target && state.message === real.message;
  return (
    <section className="panel" data-testid={`canary-${curve}`}>
      <div>
        <h2>{curve}</h2>
        <p className="small">{USED[curve]}</p>
      </div>
      <div className="risk">
        <span className="small">{state ? (state.tripped ? `Tripped in ledger ${state.tripped.ledger.toLocaleString("en-US")}` : "Alive, read from testnet just now") : "Asking testnet…"}</span>
        <strong>{state ? `${xlm(state.bounty)} XLM` : "…"}</strong>
        <span className="small">{state?.tripped ? "left in the bounty" : "for whoever breaks it (test XLM)"}</span>
      </div>
      <Id id={real.id} />
      <div className="group">
        <h3>Check that nobody has the key</h3>
        <p>The key was made from this sentence, with a recipe that gives a point on the curve and never a secret:</p>
        <p className="quote">{real.message}</p>
        {derived ? (
          <>
            <code className="mono" style={{ color: "#d9caff" }}>{derived}</code>
            <p className={matches ? "note good" : "note bad"}>{matches ? "Your browser got the same key that the contract holds." : "This is not the key that the contract holds. Don't trust this canary."}</p>
          </>
        ) : (
          <div><button type="button" className="btn line" disabled={!state} onClick={() => setDerived(real.point())}>Work out the key here</button></div>
        )}
        <p className="small">RFC 9380, <span className="mono">{real.rfc}</span></p>
      </div>
      <div className="group">
        <h3>Try to take it</h3>
        <p>Sends a made-up signature to the real contract, from a throwaway account.</p>
        {tried && <p className="note good">Refused. {meaning(tried.refusal)} <TxLink hash={tried.hash} /></p>}
        {added && <p className="note good">The bounty grew by 10 test XLM. <TxLink hash={added} /></p>}
        <div className="row">
          <button type="button" className="btn solid" disabled={!!busy} onClick={() => run("Getting a throwaway account", async () => setTried(await forgeCanary(curve)))}>Forge a signature</button>
          <button type="button" className="btn line" disabled={!!busy || !!state?.tripped} onClick={() => run("Adding to the bounty", async () => { setAdded(await addToBounty(curve, 10n * XLM)); again(); })}>Add 10 test XLM</button>
        </div>
      </div>
    </section>
  );
}

function Practice({ onTrip, onReset }: { onTrip(): void; onReset(): void }) {
  const { busy } = useStore();
  const [curve, setCurve] = useState<Curve>("Ed25519");
  const [done, setDone] = useState<Drill>();
  const start = () => {
    onReset();
    setDone(undefined);
    void run("Getting a throwaway account", () => drill(curve, setDone)).then((worked) => worked && onTrip());
  };
  return (
    <section className="panel wide" data-testid="drill">
      <h2>Watch one die</h2>
      <p>This builds a canary of your own on testnet, with the same code and a key that is public on purpose. Then it signs with that key, as someone who broke the curve could.</p>
      <Choice label="Curve" options={CURVES.map((c) => [c, c] as const)} value={curve} onChange={setCurve} />
      <Status />
      {done && (
        <>
          <Id id={done.id} />
          <ol className="steps">{done.steps.map((s) => <li key={s.hash}><span>{s.text}</span><TxLink hash={s.hash} /></li>)}</ol>
        </>
      )}
      <div className="row">
        <button type="button" className="btn gold" disabled={!!busy} onClick={start}>Break {curve} (simulation)</button>
        <a href="#/account" className="link small">See your own account react to it</a>
      </div>
    </section>
  );
}
