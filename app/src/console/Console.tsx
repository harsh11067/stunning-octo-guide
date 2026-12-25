import { type FormEvent, type RefObject, useEffect, useState } from "react";
import type { Look } from "../App.tsx";
import { refresh, unlock } from "../lib/account.ts";
import type { SceneHandle } from "../scene/scene.ts";
import { STEPS } from "../story/copy.ts";
import { reset, run, set, useStore } from "../lib/store.ts";
import { Vault } from "../lib/vault.ts";
import { Account } from "./Account.tsx";
import { ArmStep, GenesisStep, MoveStep, ScanStep } from "./Ceremony.tsx";
import { Id, Status } from "./ui.tsx";

export interface View {
  look: Look;
  scene: RefObject<SceneHandle | null>;
}

export default function Console({ look, scene, ready }: View & { ready: boolean }) {
  const { meta, vault, live } = useStore();
  const lock = Vault.lock;
  const switched = live !== undefined && (live.state.phase === 3 || live.lockdown !== "None");
  // How many of the six fires burn.
  const lit = meta.stage < 4 ? meta.stage : switched ? 6 : meta.usedSession ? 5 : 4;

  useEffect(() => {
    if (ready && meta.stage < 4) look("ceremony", (Math.max(lit, 0) + 0.9) / 6 - 0.08);
  }, [ready, lit, meta.stage]);

  useEffect(() => {
    if (!meta.account) return;
    const tick = () => void refresh().catch((e) => console.warn("refresh failed", e));
    tick();
    const t = setInterval(() => document.hidden || tick(), 15_000);
    return () => clearInterval(t);
  }, [meta.account, vault]);

  let body: React.ReactNode;
  if (lock && !vault) body = <Unlock kind={lock} />;
  else if (meta.recovering && !meta.account) body = <Waiting account={meta.recovering.account} />;
  else if (meta.stage > 1 && !vault) body = <Lost />;
  else if (meta.stage === 0) body = <ScanStep />;
  else if (meta.stage === 1) body = <GenesisStep />;
  else if (meta.stage === 2) body = <ArmStep />;
  else if (meta.stage === 3) body = <MoveStep />;
  else body = <Account look={look} scene={scene} ready={ready} />;

  return (
    <main className="console">
      <div className="panel">
        <ol className="trail" aria-label="Ceremony progress">
          {STEPS.map(([name], i) => (
            <li key={name} className={i < lit ? "lit" : ""} aria-current={i === lit ? "step" : undefined}>
              {name}
              {i < lit && <span className="sr"> done</span>}
            </li>
          ))}
        </ol>
        {body}
      </div>
    </main>
  );
}

function Unlock({ kind }: { kind: "passkey" | "password" }) {
  const [password, setPassword] = useState("");
  const phone = Vault.passkey?.where === "phone";
  const { busy } = useStore();
  const open = (e: FormEvent) => {
    e.preventDefault();
    void run("Unlocking", () => unlock(password));
  };
  return (
    <>
      <h2>Welcome back</h2>
      <form onSubmit={open}>
        <p>Your keys are encrypted in this browser. {kind === "password" ? "Your password opens them." : phone ? "The passkey on your phone opens them." : "Your passkey opens them."}</p>
        {kind === "password" && (
          <div className="field">
            <label htmlFor="unlock">Password</label>
            <input id="unlock" className="in" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
        )}
        <div className="row"><button type="submit" className="btn solid" disabled={!!busy}>{kind === "password" ? "Unlock" : phone ? "Unlock with your phone" : "Unlock with passkey"}</button></div>
        <Status />
      </form>
      <Forget />
    </>
  );
}

const Waiting = ({ account }: { account: string }) => (
  <>
    <h2>Waiting for your guardians</h2>
    <Id id={account} />
    <p>This browser holds the new key for this account. It opens here once your guardians have agreed and the waiting period is over.</p>
    <div className="row"><a href="#/recovery" className="btn solid">See the recovery</a></div>
    <Forget />
  </>
);

const Lost = () => (
  <>
    <h2>The keys are gone</h2>
    <p>This browser remembers an account, but not its keys. Site data may have been cleared.</p>
    <Forget />
  </>
);

/** Deletes the only copy of the keys, so it asks for a typed word. */
export function Forget() {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");
  if (!open) return <div><button type="button" className="link small" onClick={() => setOpen(true)}>Start over with a new account</button></div>;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        Vault.forget();
        reset();
      }}
    >
      <p className="note bad">This deletes the only copy of this account's keys. This app can't bring them back, and whatever the account holds stays locked in it.</p>
      <div className="field">
        <label htmlFor="forget">Type "delete" to confirm</label>
        <input id="forget" className="in" value={word} autoComplete="off" onChange={(e) => setWord(e.target.value)} />
      </div>
      <div className="row">
        <button type="submit" className="btn line" disabled={word.trim().toLowerCase() !== "delete"}>Delete the keys</button>
        <button type="button" className="btn line" onClick={() => setOpen(false)}>Keep them</button>
      </div>
    </form>
  );
}
