import { type RefObject, useEffect, useRef, useState } from "react";
import type { SceneHandle } from "../scene/scene.ts";
import { Address } from "./Address.tsx";
import { PHASES, STEPS } from "./copy.ts";

interface Props {
  scene: RefObject<SceneHandle | null>;
  phase: number;
  setPhase(i: number): void;
  step: number;
  setStep(i: number): void;
  goTo(id: string): (e: React.MouseEvent) => void;
}

/** The front page. Its layout and most of its words come from the design. */
export function Story({ scene, phase, setPhase, step, setStep, goTo }: Props) {
  return (
    <main data-track="">
      <section id="top" data-ch="hero" className="ch" style={{ minHeight: "100vh" }}>
        <div className="qs-copy copy hero">
          <h1>
            <span><span className="r1">Commit today.</span></span>
            <span><span className="r2">Switch at <em>Q-Day.</em></span></span>
          </h1>
          <p className="lead r3">
            QuantaSwitch ties your Stellar account to a post-quantum key now. When Ed25519 is publicly broken, an on-chain canary trips and your old key stops working.
          </p>
          <div className="row r3" style={{ gap: "14px 30px" }}>
            <a href="#/account" className="btn solid big">Arm my account</a>
            <a href="#phases" onClick={goTo("phases")} className="link">See the switch</a>
          </div>
        </div>
        <Features goTo={goTo} />
      </section>

      <section id="address" data-ch="address" className="ch" style={{ minHeight: "170vh" }}>
        <div className="qs-copy copy">
          <h2>Your address is your public key</h2>
          <p>On Stellar, a G address is the Ed25519 public key itself, written in base32. It has been public since the account was created. Paste yours and read it.</p>
          <Address onRead={(hex) => scene.current?.glyphs(hex, true)} />
        </div>
      </section>

      <section id="race" data-ch="race" className="ch" style={{ minHeight: "190vh" }}>
        <div className="qs-copy copy">
          <h2>After Q-Day, the attacker migrates first</h2>
          <p>Once Ed25519 breaks, anyone can forge the signature that approves your migration, and install their own key instead of yours.</p>
          <p>So QuantaSwitch splits the move in two. Commit the hash of a post-quantum key today, while your signature still proves it is you. Activate it later, when the day comes.</p>
        </div>
      </section>

      <section id="plan" data-ch="stellar" className="ch" style={{ minHeight: "180vh" }}>
        <div className="qs-copy copy">
          <h2>Stellar has already set out</h2>
          <p>The network is moving to quantum-resistant signatures in three stages.</p>
          <dl className="stages">
            <dt>Live</dt>
            <dd>Smart accounts can verify ML-DSA signatures on Mainnet.</dd>
            <dt>Q1 2027</dt>
            <dd>Every account can add a quantum-resistant signer and keep its address.</dd>
            <dt>Q2 2027</dt>
            <dd>The network is ready to retire Ed25519, if it needs to.</dd>
          </dl>
          <p>What is left is yours to decide: when your account crosses, and what guards it until then. That is the part QuantaSwitch handles.</p>
          <p className="small">
            Targets as of December 2026, from <a href="https://stellar.org/quantum-readiness" target="_blank" rel="noreferrer">Stellar's quantum readiness page</a>.
          </p>
        </div>
      </section>

      <section id="phases" data-ch="phases" className="ch" aria-label="The four phases" style={{ height: "520vh" }}>
        <div className="pin">
          <div className="qs-copy copy" style={{ gap: 26 }}>
            <div className="tabs">
              {PHASES.map((p, i) => (
                <button key={p.name} type="button" className="tab" aria-pressed={i === phase} onClick={() => (scene.current ? scene.current.toPhase(i) : setPhase(i))}>
                  {p.name}
                </button>
              ))}
            </div>
            <div className="stack">
              {PHASES.map((p, i) => (
                <article key={p.name} className="phase" aria-hidden={i !== phase}>
                  <h2>{p.title}</h2>
                  <p>{p.body}</p>
                  <dl className="facts">
                    <dt>Everyday spends</dt>
                    <dd>{p.spend}</dd>
                    <dt>Admin changes</dt>
                    <dd>{p.admin}</dd>
                    <dt>A forged Ed25519 key</dt>
                    <dd className="goldtext">{p.loss}</dd>
                  </dl>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>

      <Canary scene={scene} />
      <Limits scene={scene} />

      <section id="ceremony" data-ch="ceremony" className="ch" style={{ height: "680vh" }}>
        <div className="pin">
          <div className="qs-copy copy">
            <h2>Six fires to a switched account</h2>
            <ol className="fires">
              {STEPS.map(([name, text], i) => (
                <li key={name} className={i <= step ? "lit" : ""}>
                  <button type="button" aria-current={i === step ? "step" : undefined} onClick={() => (scene.current ? scene.current.toStep(i) : setStep(i))}>
                    <b>{name}</b>
                    <span>{text}</span>
                  </button>
                </li>
              ))}
            </ol>
            <div className="row">
              <a href="#/account" className="btn solid">Light the first fire</a>
              <span className="small">Real transactions on testnet, no wallet needed</span>
            </div>
          </div>
        </div>
      </section>

      <section id="end" data-ch="end" className="ch" style={{ minHeight: "160vh" }}>
        <div className="qs-copy copy end">
          <h2>Start before the gun</h2>
          <p>
            QuantaSwitch protects your account's own signature. Stellar's transaction envelopes, fee payers and consensus still use Ed25519, and a silent attacker may never trip the canary. That is why the sunset date, the panic switch and the full post-quantum phase work without it.
          </p>
          <div className="row" style={{ gap: "14px 26px" }}>
            <a href="#/account" className="btn solid big">Arm my account</a>
            <a href="#/proof" className="link">See the proof on testnet</a>
            <a href="#/learn" className="link">Read how it works</a>
          </div>
          <p className="small">Testnet only and not audited. Built for Stellar Hacks: Full Orbit.</p>
        </div>
      </section>
    </main>
  );
}

function Canary({ scene }: { scene: RefObject<SceneHandle | null> }) {
  const [tripped, setTripped] = useState(false);
  const [box, live] = useLiveCanary();
  const flip = () => {
    setTripped(!tripped);
    if (tripped) scene.current?.reset();
    else scene.current?.trip();
  };
  return (
    <section ref={box} id="canary" data-ch="canary" className="ch" style={{ minHeight: "190vh" }}>
      <div className="qs-copy copy">
        <h2>An alarm nobody holds the key to</h2>
        <p>The canary is a bounty locked behind an Ed25519 key with no known secret, derived in public with RFC 9380. A valid signature can only exist if Ed25519 is broken. A second one watches P-256, the curve in passkeys.</p>
        <p className="small">
          {live === "loading" && "Asking testnet about the real canary…"}
          {live === "failed" && "Testnet can't be reached right now, so the real canary's state is unknown."}
          {typeof live === "object" && (
            <>
              <span className="goldtext">{live.tripped ? "The real canary has tripped" : "The real canary is alive"}</span>
              {`, read from testnet just now. Bounty: ${live.bounty} test XLM. `}
              <a href={live.url} target="_blank" rel="noreferrer">See the contract</a>
            </>
          )}
        </p>
        <div className="row" style={{ gap: "14px 20px" }}>
          <button type="button" onClick={flip} className="btn gold big">{tripped ? "Reset the canary" : "Trip the demo canary"}</button>
          <span className="small">Animation only</span>
        </div>
        <div aria-live="polite" style={{ minHeight: 150 }}>
          {tripped && (
            <ul className="plain">
              <li>The contract verifies a signature that should be impossible.</li>
              <li>The bounty pays the claimant named inside the signed message, so copying it gains nothing.</li>
              <li className="goldtext">Subscribed accounts refuse Ed25519 from here on.</li>
              <li><a href="#/canary">Do it for real on testnet</a></li>
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

type LiveCanary = "loading" | "failed" | { tripped: boolean; bounty: string; url: string };
/** Reads the real canary once, when its chapter comes into view. */
function useLiveCanary(): [RefObject<HTMLElement | null>, LiveCanary] {
  const box = useRef<HTMLElement>(null);
  const [live, setLive] = useState<LiveCanary>("loading");
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      seen.disconnect();
      void Promise.all([import("../lib/canary.ts"), import("../lib/config.ts")])
        .then(async ([{ readCanary }, c]) => {
          const r = await readCanary(c.d.canary_ed25519);
          setLive({ tripped: r.tripped !== undefined, bounty: c.xlm(r.bounty), url: c.idUrl(c.d.canary_ed25519) });
        })
        .catch(() => setLive("failed"));
    });
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);
  return [box, live];
}

function Limits({ scene }: { scene: RefObject<SceneHandle | null> }) {
  const [cap, setCap] = useState(50);
  const [days, setDays] = useState(7);
  const change = (c: number, n: number) => {
    setCap(c);
    setDays(n);
    scene.current?.session(n, c / 500);
  };
  return (
    <section id="limits" data-ch="limits" className="ch" style={{ minHeight: "180vh" }}>
      <div className="qs-copy copy" style={{ gap: 22 }}>
        <h2>Know the most you can lose</h2>
        <p>Daily spending runs on short-lived session keys with a cap. Each star over the causeway is one day a key stays lit. When the last goes out, the key is worthless.</p>
        <CapSliders cap={cap} days={days} onChange={change} />
        <p aria-live="polite" className="loss">At most {(cap * days).toLocaleString("en-US")} XLM, then it expires</p>
        <p>If lattice cryptography falls too, a printed sheet holds a one-time key built only on SHA-256. It replaces your main key once, then never works again.</p>
      </div>
    </section>
  );
}

export function CapSliders({ cap, days, onChange, id = "qs" }: { cap: number; days: number; onChange(cap: number, days: number): void; id?: string }) {
  return (
    <div className="field">
      <label htmlFor={`${id}-cap`} className="split" style={{ fontWeight: 400 }}><span>Daily cap</span><span>{cap} XLM</span></label>
      <input id={`${id}-cap`} className="range" type="range" min="10" max="500" step="10" value={cap} onChange={(e) => onChange(+e.target.value, days)} />
      <label htmlFor={`${id}-days`} className="split" style={{ fontWeight: 400 }}><span>Session length</span><span>{days} {days === 1 ? "day" : "days"}</span></label>
      <input id={`${id}-days`} className="range" type="range" min="1" max="30" step="1" value={days} onChange={(e) => onChange(cap, +e.target.value)} />
    </div>
  );
}

const ICONS = {
  shield: ["M16 3l11 4v8c0 7-4.6 11.6-11 14C9.6 26.6 5 22 5 15V7z", "M16 10l1.5 4.5L22 16l-4.5 1.5L16 22l-1.5-4.5L10 16l4.5-1.5z"],
  layers: ["M16 5l12 6-12 6L4 11z", "M4 16l12 6 12-6", "M4 21l12 6 12-6"],
  cells: ["M16 3l6 3.5v7L16 17l-6-3.5v-7z", "M9 15l6 3.5v7L9 29l-6-3.5v-7z", "M23 15l6 3.5v7L23 29l-6-3.5v-7z"],
  bolt: ["M18 3L7 18h8l-2 11 12-16h-8z"],
  radar: ["M4 16a12 12 0 1 0 24 0a12 12 0 1 0-24 0", "M9.5 16a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0", "M14.5 16a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0", "M16 2v5M16 25v5M2 16h5M25 16h5"],
};
const FEATURES: [string, keyof typeof ICONS, string, string][] = [
  ["canary", "shield", "Quantum Canary", "On-chain tripwire that trips when Ed25519 breaks"],
  ["phases", "layers", "Armed Mode", "Pre-commit now, switch when the day comes"],
  ["limits", "cells", "Algorithm Diversity", "ML-DSA, plus hash-based break-glass recovery"],
  ["limits", "bolt", "Bounded Sessions", "Short-lived, capped keys with a clear loss limit"],
  ["address", "radar", "Exposure Radar", "See what your address already gives away"],
];
function Features({ goTo }: Pick<Props, "goTo">) {
  return (
    <div className="feat r3">
      {FEATURES.map(([id, icon, name, text]) => (
        <a key={name} href={`#${id}`} onClick={goTo(id)}>
          <svg width="30" height="30" viewBox="0 0 32 32" fill="none" stroke="#c4b2ff" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
            {ICONS[icon].map((path) => <path key={path} d={path} />)}
          </svg>
          <b>{name}</b>
          <span>{text}</span>
        </a>
      ))}
    </div>
  );
}
