import { type FormEvent, useEffect, useState } from "react";
import { Id, Status, TxLink } from "../console/ui.tsx";
import { short, span } from "../lib/config.ts";
import { KINDS, type Kind, type Lookup, type Request, adopt, approve, askForPanic, askForRecovery, decode, encode, finish, lookUp, merge, send } from "../lib/recovery.ts";
import { get, run, setMeta, useStore } from "../lib/store.ts";
import { Vault } from "../lib/vault.ts";
import { Legacy } from "./Legacy.tsx";
import { Choice, Copy, Page, type PageProps } from "./Page.tsx";

export default function Recovery({ look, ready, param }: PageProps) {
  const { meta, vault } = useStore();
  const [side, setSide] = useState<"lost" | "guardian">("lost");
  // The chain may have taken the new key while this page was closed.
  useEffect(() => void adopt().catch((e: unknown) => console.warn(e)), [vault]);
  return (
    <Page
      title="Lose the key, keep the account" look={look} ready={ready} view={["limits", 0.3]}
      lead="Guardians you chose beforehand can give your account a new key. They have to agree, everyone can see it coming, and you have days to stop it."
    >
      <div className="cols">
        <Find first={param ?? meta.recovering?.account ?? meta.account ?? ""} />
        <section className="panel" aria-label="Recover or help">
          <Choice label="Who are you?" options={[["lost", "Someone needs help"], ["guardian", "I'm a guardian"]]} value={side} onChange={setSide} />
          {side === "lost" ? <Ask /> : <Guard />}
        </section>
      </div>
      <section className="panel wide">
        <h2>How it stays safe</h2>
        <dl className="stages">
          <dt>Agree</dt><dd>As many guardians as you decided must sign the same request. Fewer can do nothing.</dd>
          <dt>Wait</dt><dd>The new key takes effect only after the waiting period, 3 days for accounts made here. The watchtower can alert you when it starts.</dd>
          <dt>Veto</dt><dd>If you still have your keys, you cancel it from your account page.</dd>
          <dt>Q-Day</dt><dd>Once an account is locked down, guardians with G addresses stop counting, because their signatures could be forged. Guardians who use QuantaSwitch accounts keep working.</dd>
        </dl>
      </section>
      <Legacy />
    </Page>
  );
}

function Find({ first }: { first: string }) {
  const { busy, meta } = useStore();
  const [id, setId] = useState(first);
  const [found, setFound] = useState<Lookup>();
  const [problem, setProblem] = useState("");
  const [sent, setSent] = useState<string>();
  const read = () => lookUp(id.trim()).then((r) => { setFound(r); setProblem(""); }, (e: Error) => { setFound(undefined); setProblem(e.message); });
  useEffect(() => void (first && read()), []);
  const wait = found?.recovery ? found.recovery.executeAfter - found.ledger : 0;
  return (
    <section className="panel" aria-label="Account" data-testid="lookup">
      <h2>Who guards this account?</h2>
      <form onSubmit={(e) => { e.preventDefault(); setSent(undefined); void read(); }}>
        <div className="field">
          <label htmlFor="acct">Account address</label>
          <input id="acct" className="in" placeholder="C…" autoComplete="off" spellCheck={false} value={id} onChange={(e) => setId(e.target.value)} />
        </div>
        {problem && <p className="note bad" role="alert">{problem}</p>}
        <div><button type="submit" className="btn line">Look it up</button></div>
      </form>
      {found && (
        <div className="group">
          {found.guardians.members.length === 0 ? (
            <p>This account has no guardians. Its owner can add some on the account page, under Switch.</p>
          ) : (
            <>
              <p>{found.guardians.threshold} of {found.guardians.members.length} must agree, then everyone waits {span(found.guardians.delay_ledgers)}.</p>
              <ul className="steps">
                {found.guardians.members.map((m) => (
                  <li key={m}><Id id={m} />{m === meta.account && <span className="goldtext">You</span>}{m.startsWith("G") && <small>Signs with Ed25519, so it stops counting after Q-Day.</small>}</li>
                ))}
              </ul>
            </>
          )}
          {found.recovery ? (
            <div className="note bad">
              <p>A new key is on its way. {wait > 0 ? `It can take effect in ${span(wait)}.` : "The wait is over."}</p>
              {wait <= 0 && <button type="button" className="btn solid small" disabled={!!busy} onClick={() => run("Installing the new key", async () => { setSent(await finish(found.id)); await read(); })}>Finish the recovery</button>}
              {found.id === meta.account && <a href="#/account">Veto it on your account page</a>}
            </div>
          ) : (
            found.guardians.members.length > 0 && <p className="small">No recovery is under way.</p>
          )}
          {sent && <p className="note good">Done. The new key controls the account. <TxLink hash={sent} /></p>}
        </div>
      )}
    </section>
  );
}

/** Starts a request, collects the signatures and sends it. */
function Ask() {
  const { meta, vault, busy } = useStore();
  const [kind, setKind] = useState<Kind>("recovery_initiate");
  const [id, setId] = useState("");
  const [found, setFound] = useState<Lookup>();
  const [asked, setAsked] = useState<string[]>([]);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [r, setR] = useState<Request | undefined>(() => {
    try {
      return meta.recovering && decode(meta.recovering.code);
    } catch {
      return undefined;
    }
  });
  const [reply, setReply] = useState("");
  const [sent, setSent] = useState<string>();

  if (sent)
    return (
      <>
        <h2>It is on the ledger</h2>
        <p className="note good">{r?.kind === "guardian_panic" ? "The account refuses Ed25519 from now on." : "The waiting period has started."} <TxLink hash={sent} /></p>
        {r?.kind === "recovery_initiate" && <p>Come back to this browser when the wait is over and press "Finish the recovery". Your new key is stored here, encrypted.</p>}
      </>
    );

  if (r) {
    const missing = r.guardians.filter((g) => !g.signed).length;
    const add = (e: FormEvent) => {
      e.preventDefault();
      try {
        const next = merge(r, decode(reply));
        if (next.guardians.filter((g) => !g.signed).length === missing) throw new Error("That code has no new signature in it.");
        setR(next);
        const { recovering } = get().meta;
        if (recovering) setMeta({ recovering: { ...recovering, code: encode(next.call) } });
        setReply("");
        setProblem("");
      } catch (err) {
        setProblem((err as Error).message);
      }
    };
    return (
      <>
        <h2>{missing ? "Ask your guardians to sign" : "Everyone has signed"}</h2>
        <ul className="steps">{r.guardians.map((g) => <li key={g.id}><span className="mono">{short(g.id)}</span><span className={g.signed ? "goldtext" : ""}>{g.signed ? "Signed" : "Waiting"}</span></li>)}</ul>
        {missing > 0 ? (
          <>
            <p>Send them this code. It holds no secret. They open this page, choose "I'm a guardian", and send you back a signed one. Signatures last a day.</p>
            <textarea className="in code" rows={3} readOnly value={encode(r.call)} aria-label="Request code" data-testid="request" />
            <div className="row"><Copy text={encode(r.call)}>Copy the code</Copy></div>
            <form onSubmit={add}>
              <div className="field">
                <label htmlFor="reply">A signed code from a guardian</label>
                <textarea id="reply" className="in code" rows={3} spellCheck={false} value={reply} onChange={(e) => setReply(e.target.value)} />
              </div>
              {problem && <p className="note bad" role="alert">{problem}</p>}
              <div className="row"><button type="submit" className="btn solid" disabled={!reply.trim()}>Add the signature</button></div>
            </form>
          </>
        ) : (
          <>
            <Status />
            <div className="row"><button type="button" className="btn solid" disabled={!!busy} onClick={() => run("Sending the request", async () => setSent(await send(r)))}>{r.kind === "guardian_panic" ? "Lock Ed25519 out" : "Start the recovery"}</button></div>
          </>
        )}
        <div><button type="button" className="link small" onClick={() => setR(undefined)}>Make a different request</button></div>
      </>
    );
  }

  const find = (e: FormEvent) => {
    e.preventDefault();
    void run("Reading the guardians", async () => {
      const f = await lookUp(id.trim());
      if (f.guardians.members.length === 0) throw new Error("This account has no guardians, so only its recovery sheet can help.");
      setFound(f);
      const useful = f.guardians.members.filter((m) => f.lockdown === "None" || !m.startsWith("G"));
      setAsked(useful.slice(0, f.guardians.threshold));
    });
  };
  const ask = (e: FormEvent) => {
    e.preventDefault();
    if (asked.length !== found!.guardians.threshold) return setProblem(`Pick ${found!.guardians.threshold}. That is how many must agree.`);
    if (kind === "recovery_initiate" && !vault && password.length < 10) return setProblem("Use at least 10 characters.");
    setProblem("");
    void run("Preparing the request", async () => setR(kind === "recovery_initiate" ? await askForRecovery(found!.id, asked, password) : await askForPanic(found!.id, asked)));
  };
  return !found ? (
    <form onSubmit={find}>
      <h2>Ask the guardians</h2>
      <p>For yourself, if you lost your ML-DSA key. Or for a friend whose account is in danger.</p>
      <div className="field">
        <label htmlFor="lost">The account that needs help</label>
        <input id="lost" className="in" placeholder="C…" autoComplete="off" spellCheck={false} value={id} onChange={(e) => setId(e.target.value)} />
      </div>
      <Status />
      <div className="row"><button type="submit" className="btn solid" disabled={!!busy || !id.trim()}>Continue</button></div>
      {Vault.lock && !vault && <p className="small">This browser holds a locked account. <a href="#/account">Unlock it</a> first if the two belong together.</p>}
    </form>
  ) : (
    <form onSubmit={ask}>
      <h2>What should they sign?</h2>
      {(Object.keys(KINDS) as Kind[]).map((k) => (
        <label className="check" key={k}>
          <input type="radio" name="kind" checked={k === kind} onChange={() => setKind(k)} />
          <span>{KINDS[k]}<br /><span className="small">{k === "recovery_initiate" ? "You make the new key in this browser. It takes over after the waiting period." : "Takes effect at once. The ML-DSA key keeps control."}</span></span>
        </label>
      ))}
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0, gap: 8 }}>
        <legend>Who will you ask? Pick {found.guardians.threshold}.</legend>
        {found.guardians.members.map((m) => (
          <label className="check" key={m}>
            <input type="checkbox" checked={asked.includes(m)} onChange={(e) => setAsked(e.target.checked ? [...asked, m] : asked.filter((x) => x !== m))} />
            <span className="mono">{short(m)}</span>
          </label>
        ))}
      </fieldset>
      {found.classical.length > 0 && <p className="small">Guardians with a G address have to sign with the SDK. This page signs for QuantaSwitch accounts.</p>}
      {kind === "recovery_initiate" && !vault && (
        <div className="field">
          <label htmlFor="newpw">A password for the new key</label>
          <input id="newpw" className="in" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          <p className="small">The key is stored in this browser, encrypted with it.</p>
        </div>
      )}
      {problem && <p className="note bad" role="alert">{problem}</p>}
      <Status />
      <div className="row">
        <button type="submit" className="btn solid" disabled={!!busy}>Make the request</button>
        <button type="button" className="btn line" onClick={() => setFound(undefined)}>Back</button>
      </div>
    </form>
  );
}

/** Reads a request, shows what it does, and signs it with this browser's account. */
function Guard() {
  const { meta, vault, live, busy } = useStore();
  const [text, setText] = useState("");
  const [r, setR] = useState<Request>();
  const [problem, setProblem] = useState("");
  const mine = r?.guardians.find((g) => g.id === meta.account);
  const open = (e: FormEvent) => {
    e.preventDefault();
    try {
      setR(decode(text));
      setProblem("");
    } catch (err) {
      setProblem((err as Error).message);
    }
  };
  if (!r)
    return (
      <form onSubmit={open}>
        <h2>Someone sent you a code</h2>
        <p>Paste it to see exactly what it asks for. Nothing is signed yet.</p>
        <div className="field">
          <label htmlFor="code">Request code</label>
          <textarea id="code" className="in code" rows={4} spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        {problem && <p className="note bad" role="alert">{problem}</p>}
        <div className="row"><button type="submit" className="btn solid" disabled={!text.trim()}>Read it</button></div>
      </form>
    );
  return (
    <>
      <h2>{KINDS[r.kind]}</h2>
      <Id id={r.account} />
      {r.newKey && (
        <div className="field">
          <span>Hash of the new key</span>
          <code className="mono" style={{ color: "#d9caff" }}>{r.newKey.match(/.{8}/g)!.join(" ")}</code>
        </div>
      )}
      <p className="note">Call the owner before you sign, on a number you already had. Whoever holds the new key will own the account.</p>
      <ul className="steps">{r.guardians.map((g) => <li key={g.id}><span className="mono">{short(g.id)}{g.id === meta.account ? " (you)" : ""}</span><span className={g.signed ? "goldtext" : ""}>{g.signed ? "Signed" : "Not yet"}</span></li>)}</ul>
      {!mine && <p className="note bad">{meta.account ? "The account in this browser isn't one of them." : "This browser holds no account."} Open this page where your guardian account lives.</p>}
      {mine && !vault && <p className="note">Your account is locked. <a href="#/account">Unlock it</a>, then come back and paste the code again.</p>}
      <Status />
      {mine?.signed ? (
        <>
          <p className="note good">Signed. Send this code back.</p>
          <textarea className="in code" rows={3} readOnly value={encode(r.call)} aria-label="Signed code" data-testid="signed" />
          <div className="row"><Copy text={encode(r.call)}>Copy the signed code</Copy></div>
        </>
      ) : (
        <div className="row">
          <button type="button" className="btn solid" disabled={!!busy || !mine || !vault || !live} onClick={() => run("Signing", async () => setR(await approve(r)))}>Sign as a guardian</button>
          <button type="button" className="btn line" onClick={() => setR(undefined)}>Don't sign</button>
        </div>
      )}
    </>
  );
}
