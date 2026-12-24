import { toHex } from "@quantaswitch/sdk";
import { type FormEvent, useEffect, useState } from "react";
import * as chain from "../lib/account.ts";
import { parseXlm, span, xlm } from "../lib/config.ts";
import { meaning } from "../lib/errors.ts";
import { newSheet, sheetKey } from "../lib/sheet.ts";
import { get, run, set, useStore } from "../lib/store.ts";
import { CapSliders } from "../story/Story.tsx";
import { PHASES } from "../story/copy.ts";
import { GuardianFields, parseGuardians } from "./Ceremony.tsx";
import { Forget, type View } from "./Console.tsx";
import { Id, Sheet, Status, TxLink } from "./ui.tsx";

const TABS = ["Pay", "Limits", "Attack", "Switch", "Activity"] as const;
type Tab = (typeof TABS)[number];

export function Account({ look, scene, ready }: View & { ready: boolean }) {
  const { meta, live } = useStore();
  const [tab, setTab] = useState<Tab>("Pay");
  const phase = live?.state.phase;
  const locked = live !== undefined && live.lockdown !== "None";

  // The statue shows the account's real phase, and the arch its canaries.
  useEffect(() => {
    if (!ready || phase === undefined) return;
    if (tab === "Limits") look("limits", 0.3);
    else if (tab === "Attack") look("canary", 0.3);
    else look("phases", phase / 4 + 0.06);
  }, [ready, tab, phase]);
  useEffect(() => {
    if (locked) scene.current?.trip();
    else scene.current?.reset();
  }, [locked, ready]);

  if (!live)
    return (
      <>
        <h2>Reading your account</h2>
        {meta.account && <Id id={meta.account} />}
        <p className="small">If this takes longer than a minute, testnet may be down, or it was reset and the account is gone.</p>
        <Status />
        <Forget />
      </>
    );
  const { state, ledger } = live;
  return (
    <>
      <div className="group">
        <h2>{locked && state.phase < 3 ? "Locked down" : PHASES[state.phase]!.name}</h2>
        <Id id={state.id} />
        <div className="risk">
          <span className="small">A forged Ed25519 signature could take now</span>
          <strong data-testid="risk">{xlm(live.atRisk)} XLM</strong>
          <span className="small">of the {xlm(live.balance)} XLM in this account</span>
        </div>
        <p className="small">
          {locked ? `${LOCK[live.lockdown] ?? live.lockdown} ` : state.phase < 3 && state.sunset ? `Ed25519 retires by itself in ${span(state.sunset - ledger)}. ` : ""}
          {state.canaries.length > 0 && !locked && state.phase < 3 && `Watching ${state.canaries.length} ${state.canaries.length === 1 ? "canary" : "canaries"}.`}
        </p>
        {state.recovery && (
          <div className="note bad">
            <p>Your guardians are giving this account a new key. {state.recovery.executeAfter > ledger ? `It takes effect in ${span(state.recovery.executeAfter - ledger)}.` : "It can take effect now."}</p>
            <button type="button" className="btn line small" onClick={() => run("Vetoing", () => chain.admin("recovery_veto", {}, "Recovery vetoed"))}>Veto it</button>
          </div>
        )}
      </div>
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} id={`tab-${t}`} type="button" role="tab" className="tab" aria-selected={t === tab} aria-controls="tabpanel" onClick={() => { setTab(t); set({ error: undefined }); }}>
            {t}
          </button>
        ))}
      </div>
      <div id="tabpanel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="group">
        {tab === "Pay" && <Pay />}
        {tab === "Limits" && <Limits onChange={(cap, days) => scene.current?.session(days, cap / 500)} />}
        {tab === "Attack" && <Attack />}
        {tab === "Switch" && <Switch />}
        {tab === "Activity" && <Activity />}
      </div>
    </>
  );
}

const LOCK: Record<string, string> = {
  CanaryTripped: "A canary tripped, so Ed25519 is refused for good.",
  Sunset: "The sunset date passed, so Ed25519 is refused for good.",
  OwnerPanic: "You pressed panic, so Ed25519 is refused.",
  GuardianPanic: "Your guardians pressed panic, so Ed25519 is refused for good.",
};

function Pay() {
  const { meta, live, busy } = useStore();
  const [to, setTo] = useState(meta.source?.address ?? "");
  const [amount, setAmount] = useState("5");
  const [picked, setPicked] = useState<chain.How>();
  const [ready, setReady] = useState<chain.Payment>();
  const [problem, setProblem] = useState("");
  const [sent, setSent] = useState<string>();
  const stroops = parseXlm(amount);
  const ways = chain.waysToPay(live!, stroops ?? 0n);
  const how = picked && ways.includes(picked) ? picked : ways[0]!;

  const review = (e: FormEvent) => {
    e.preventDefault();
    setSent(undefined);
    if (!chain.validRecipient(to.trim())) return setProblem("That is not a Stellar address.");
    if (!stroops) return setProblem("The amount must be a number above zero, with at most 7 decimals.");
    if (stroops > live!.balance) return setProblem(`The account holds ${xlm(live!.balance)} XLM.`);
    setProblem("");
    void run("Signing", async () => setReady(await chain.preparePayment(to.trim(), stroops, how)));
  };

  if (ready)
    return (
      <>
        <h3>You are about to authorize</h3>
        <ul className="steps">{ready.says.map((s, i) => <li key={i}>{sentence(s)}</li>)}</ul>
        <p className="small">Signed with {chain.HOW[ready.how.split(":")[0]!]}. It works once, and expires in about 5 minutes.</p>
        <Status />
        <div className="row">
          <button type="button" className="btn solid" disabled={!!busy} onClick={() => run("Sending", async () => { setSent(await chain.sendPayment(ready)); setReady(undefined); })}>Send it</button>
          <button type="button" className="btn line" disabled={!!busy} onClick={() => setReady(undefined)}>Go back</button>
        </div>
      </>
    );
  return (
    <form onSubmit={review}>
      <div className="field">
        <label htmlFor="to">Send to</label>
        <input id="to" className="in" placeholder="G… or C…" autoComplete="off" spellCheck={false} value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="amount">Amount in XLM</label>
        <input id="amount" className="in" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="how">Sign with</label>
        <select id="how" className="in" value={how} onChange={(e) => setPicked(e.target.value as chain.How)}>
          {ways.map((w) => <option key={w} value={w}>{label(w, live!)}</option>)}
        </select>
      </div>
      {problem && <p className="note bad" role="alert">{problem}</p>}
      <Status />
      {sent && <p className="note good">Sent. <TxLink hash={sent} /></p>}
      <div className="row"><button type="submit" className="btn solid" disabled={!!busy}>Review payment</button></div>
    </form>
  );
}
function label(how: chain.How, live: chain.Live): string {
  if (!how.startsWith("session:")) return { classical: "Ed25519 alone, from the allowance", pq: "ML-DSA", hybrid: "Ed25519 and ML-DSA together" }[how as "pq"];
  const s = live.sessions.find((x) => `session:${x.id}` === how);
  return `Session key ${how.slice(8)}, ${xlm(s?.left ?? 0n)} XLM left today`;
}
/** Amounts in a signed entry are raw units. Native ones are shown as XLM. */
function sentence(c: chain.Payment["says"][number]): string {
  const [, to, amount] = c.args as [string, string, bigint];
  return c.fn === "transfer" && typeof amount === "bigint" ? `Send ${xlm(amount)} XLM to ${to}` : c.text;
}

function Limits({ onChange }: { onChange(cap: number, days: number): void }) {
  const { live, busy } = useStore();
  const [cap, setCap] = useState(50);
  const [days, setDays] = useState(7);
  const { state, sessions, lockdown, ledger } = live!;
  const refused = state.phase === 3 || lockdown !== "None";
  return (
    <>
      {refused ? (
        <p>These session keys use Ed25519, so they stopped working with it. Pay with your ML-DSA key.</p>
      ) : (
        <>
          <p>A session key pays without your main keys. If someone steals it, this is all they can get.</p>
          <CapSliders id="new" cap={cap} days={days} onChange={(c, n) => { setCap(c); setDays(n); onChange(c, n); }} />
          <p className="loss" aria-live="polite">At most {(cap * days).toLocaleString("en-US")} XLM, then it expires</p>
          <Status />
          <div className="row">
            <button type="button" className="btn solid" disabled={!!busy} onClick={() => run("Creating the session key", () => chain.addSession(parseXlm(`${cap}`)!, days))}>Create session key</button>
          </div>
        </>
      )}
      {sessions.length > 0 && (
        <ul className="steps">
          {sessions.map((s) => (
            <li key={s.id}>
              <span>Session {s.id}: {xlm(s.perDay)} XLM a day{s.mine ? "" : ", key not in this browser"}</span>
              <button type="button" className="btn line small" disabled={!!busy} onClick={() => run("Revoking", () => chain.admin("revoke_session", { id: s.id }, `Session ${s.id} revoked`))}>Revoke</button>
              <small>{xlm(s.left)} XLM left today, ends in {span(s.expiresAt - ledger)}</small>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const ATTACKS: [chain.AttackId, string, string][] = [
  ["takeover", "Replace your ML-DSA key with mine", "This is how an attacker migrates first."],
  ["drain", "Take the whole balance", "A forged signature on one big transfer."],
  ["skim", "Take 1 XLM", "Small enough to fit inside the daily allowance."],
  ["replay", "Send your last payment again", "The exact signed bytes, copied from the ledger."],
  ["canary", "Steal the real canary's bounty", "With a made-up signature, since nobody has a real one."],
];
function Attack() {
  const { live, busy } = useStore();
  const [done, setDone] = useState<Partial<Record<chain.AttackId, chain.Outcome>>>({});
  const go = (id: chain.AttackId) => run("Attacking", async () => { const r = await chain.attack(id); setDone((old) => ({ ...old, [id]: r })); });
  return (
    <>
      <p>Be the attacker with the quantum computer. Each attack signs with this account's real Ed25519 key, because a perfect forgery looks exactly the same. It is sent to testnet from a stranger's account, and the contract decides.</p>
      <Status />
      <ul className="steps">
        {ATTACKS.map(([id, name, why]) => {
          const r = done[id];
          const off = id === "replay" && !chain.canReplay();
          return (
            <li key={id} data-testid={`attack-${id}`}>
              <span>{name}</span>
              <button type="button" className="btn line small" disabled={!!busy || off} onClick={() => go(id)}>Attack</button>
              <small>{off ? "Send a payment first. Then try to replay it." : why}</small>
              {r && (
                <small className={r.refusal ? "note good" : "note bad"}>
                  {r.refusal ? `Refused. ${meaning(r.refusal)} ` : live!.state.phase === 1 ? "It worked. The allowance is what you accepted to risk, and this came out of it. " : "It worked. "}
                  <TxLink hash={r.hash} />
                </small>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Switch() {
  const { meta, live, busy } = useStore();
  const { state, lockdown } = live!;
  const locked = lockdown !== "None";
  const act = (text: string, fn: string, done: string) => (
    <button type="button" className="btn solid" disabled={!!busy} onClick={() => run("Signing with your keys", () => chain.admin(fn, {}, done))}>{text}</button>
  );
  const rehearsable = meta.rehearsal && state.canaries.includes(meta.rehearsal) && !live!.trippedCanaries.includes(meta.rehearsal);
  return (
    <>
      <Status />
      {state.phase === 1 && !locked && (
        <div className="group">
          <h3>Require both keys</h3>
          <p>From now on every main-key payment needs Ed25519 and ML-DSA. The account is safe while either one holds.</p>
          <div>{act("Go Hybrid", "begin_migration", "Hybrid: every main-key payment needs both keys")}</div>
        </div>
      )}
      {(state.phase === 2 || (state.phase === 1 && locked)) && (
        <div className="group">
          <h3>Delete the old key</h3>
          <p>The Ed25519 key is erased from the account. This can't be undone, and ML-DSA alone controls it afterwards.</p>
          <div>{act("Finish the switch", "finalize_migration", "Post-quantum: the Ed25519 key was deleted")}</div>
        </div>
      )}
      {state.phase === 3 && <p className="note good">The switch is complete. No Ed25519 signature works on this account any more.</p>}
      {state.phase < 3 && !locked && (
        <>
          <div className="group">
            <h3>Rehearse Q-Day</h3>
            {rehearsable ? (
              <>
                <p>Trips your simulation canary with its public key. The account sees it and refuses Ed25519. As on the real day, this lockdown is permanent. Your ML-DSA key keeps full control.</p>
                <div><button type="button" className="btn gold" disabled={!!busy} onClick={() => run("Rehearsing Q-Day", chain.rehearseQDay)}>Break Ed25519 (simulation)</button></div>
              </>
            ) : (
              <p>This account was armed without a rehearsal canary.</p>
            )}
          </div>
          <div className="group">
            <h3>Panic</h3>
            <p>Refuses Ed25519 at once, without waiting for any canary. You can lift it again after your guardians' waiting period.</p>
            <div>{act("Lock Ed25519 out now", "panic_lockdown", "Panic: Ed25519 is refused")}</div>
          </div>
        </>
      )}
      {lockdown === "OwnerPanic" && state.phase < 3 && (
        <div className="group">
          <h3>Lift the lockdown</h3>
          <div>{act("Allow Ed25519 again", "lift_owner_panic", "Lockdown lifted")}</div>
        </div>
      )}
      <GuardianForm />
      <Rescue />
      <Forget />
    </>
  );
}

function GuardianForm() {
  const { live, busy } = useStore();
  const now = live!.guardians;
  const [members, setMembers] = useState(now?.members.join("\n") ?? "");
  const [threshold, setThreshold] = useState(`${now?.threshold || 1}`);
  const [problem, setProblem] = useState("");
  const save = (e: FormEvent) => {
    e.preventDefault();
    const g = parseGuardians(members, threshold);
    if (typeof g === "string") return setProblem(g);
    setProblem("");
    void run("Saving guardians", () =>
      chain.admin("set_guardians", { guardians: { ...g, delay_ledgers: now?.delay_ledgers ?? chain.RECOVERY_DELAY } }, g.members.length ? `Guardians: ${g.threshold} of ${g.members.length} must agree` : "Guardians removed"));
  };
  return (
    <form className="group" onSubmit={save}>
      <h3>Guardians</h3>
      <p>{now?.members.length ? `${now.threshold} of ${now.members.length} guardians can give this account a new key.` : "Nobody can recover this account for you yet."}</p>
      <GuardianFields members={members} setMembers={setMembers} threshold={threshold} setThreshold={setThreshold} />
      {problem && <p className="note bad" role="alert">{problem}</p>}
      <div className="row"><button type="submit" className="btn line" disabled={!!busy}>Save guardians</button><a href="#/recovery" className="link small">How recovery works</a></div>
    </form>
  );
}

function Rescue() {
  const { vault, busy } = useStore();
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState("");
  const [fresh] = useState(newSheet);
  const [ready, setReady] = useState(false);
  const [problem, setProblem] = useState("");
  const send = (root: Uint8Array) =>
    void run("Signing with the recovery sheet", () => chain.useSheet(words, root)).then((worked) => {
      if (worked) setOpen(false);
      setReady(false);
    });
  const pending = vault?.secrets.rescue;
  return (
    <div className="group">
      <h3>Recovery sheet</h3>
      <p>Replaces your ML-DSA key using the 24 printed words. The sheet works once, so you get a new one first.</p>
      {pending ? (
        <div>
          <p className="note">A rescue was signed but didn't land. Sending it again is safe, because it is the same signature.</p>
          <button type="button" className="btn solid" disabled={!!busy} onClick={() => run("Sending the rescue again", () => chain.useSheet("", new Uint8Array(32)))}>Send it again</button>
        </div>
      ) : !open ? (
        <div><button type="button" className="btn line" onClick={() => setOpen(true)}>Use the sheet</button></div>
      ) : ready ? (
        <Sheet words={fresh} action="Install the new key" onDone={() => send(sheetKey(fresh).root)} />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            try {
              if (get().meta.root !== toHex(sheetKey(words).root)) throw new Error("These words belong to a different sheet.");
              setProblem("");
              setReady(true);
            } catch (err) {
              setProblem((err as Error).message);
            }
          }}
        >
          <div className="field">
            <label htmlFor="sheet">The 24 words, in order</label>
            <textarea id="sheet" className="in" rows={4} spellCheck={false} autoComplete="off" value={words} onChange={(e) => setWords(e.target.value)} />
          </div>
          {problem && <p className="note bad" role="alert">{problem}</p>}
          <div><button type="submit" className="btn solid">Continue</button></div>
        </form>
      )}
    </div>
  );
}

function Activity() {
  const { meta } = useStore();
  if (!meta.log.length) return <p>Nothing has happened yet.</p>;
  return (
    <ul className="steps">
      {meta.log.map((e) => (
        <li key={`${e.at}${e.hash ?? e.text}`}>
          <span>{e.text}</span>
          {e.hash ? <TxLink hash={e.hash}>Transaction</TxLink> : <span />}
          <small>{new Date(e.at).toLocaleString()}</small>
        </li>
      ))}
    </ul>
  );
}
