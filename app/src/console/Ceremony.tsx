import type { Plan } from "@quantaswitch/radar/plan";
import type { ScanResult } from "@quantaswitch/radar/scan";
import { toHex } from "@quantaswitch/sdk";
import { type FormEvent, useEffect, useState } from "react";
import * as chain from "../lib/account.ts";
import { parseXlm, xlm } from "../lib/config.ts";
import { type Where, passkeysAvailable } from "../lib/passkey.ts";
import { newSheet, sheetKey } from "../lib/sheet.ts";
import { log, run, setMeta, useStore } from "../lib/store.ts";
import { Id, Sheet, Status } from "./ui.tsx";
import { WalletLine } from "./WalletLine.tsx";

const WAITING = "Waiting for your wallet. If it's locked, it asks for your password first";

export function ScanStep() {
  const { meta, busy } = useStore();
  const [found, setFound] = useState<ScanResult>();
  const source = meta.source;
  const choose = (label: string, pick: () => Promise<string>) => run(label, async () => setFound(await chain.scan(await pick())));
  useEffect(() => {
    if (source && !found && !busy) void run("Reading the account", async () => setFound(await chain.scan(source.address)));
  }, []);

  const again = () => {
    setMeta({ source: undefined });
    setFound(undefined);
  };
  if (source && found) {
    const absent = found.verdict === "NOT_FOUND";
    return (
      <>
        <h2>{absent ? "This account isn't on testnet yet" : "This account is exposed"}</h2>
        {source.kind === "freighter" ? <WalletLine address={source.address} onDisconnect={again} onSwitch={() => choose(WAITING, chain.connectWallet)} /> : <Id id={source.address} />}
        <p>{absent ? "A Stellar account exists once it holds some XLM. Friendbot gives out test XLM for free." : found.reasons.join(" ")}</p>
        {found.classic && <p>It holds {found.classic.balances.map((b) => `${Number(b.amount).toLocaleString("en-US")} ${b.asset.split(":")[0]}`).join(", ") || "nothing yet"}.</p>}
        <Status />
        <div className="row">
          {absent
            ? <button type="button" className="btn solid" disabled={!!busy} onClick={() => choose("Asking Friendbot for test XLM", async () => (await chain.fund(source.address), source.address))}>Get test XLM</button>
            : <button type="button" className="btn solid" disabled={!!busy} onClick={() => setMeta({ stage: 1 })}>Continue to Genesis</button>}
        </div>
      </>
    );
  }
  return (
    <>
      <h2>Which account should cross?</h2>
      <p>Everything here runs on testnet with play money. The page talks straight to the network. No server of ours is involved.</p>
      <div className="row">
        <button type="button" className="btn solid" disabled={!!busy} onClick={() => choose("Creating an account with 10,000 test XLM", chain.createTestSource)}>Create a test account</button>
        <button type="button" className="btn line" disabled={!!busy} onClick={() => choose(WAITING, chain.connectWallet)}>Connect wallet</button>
      </div>
      <p className="small">Connect wallet works with Varial, the wallet that used to be called Freighter. It shares your address and signs what you approve. This page never sees its keys and never asks for a recovery phrase.</p>
      <Status />
      <div><button type="button" className="link small" onClick={() => setMeta({ stage: 1 })}>Skip, I only want a new account</button></div>
    </>
  );
}

export function GenesisStep() {
  const { vault, busy, cancel } = useStore();
  const [words] = useState(newSheet);
  const [how, setHow] = useState<Where | "password">();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [problem, setProblem] = useState("");
  // Never overrides a choice that was already made.
  useEffect(() => void passkeysAvailable().then((yes) => setHow((h) => h ?? (yes ? "device" : "password"))), []);
  const pick = (h: Where | "password") => {
    cancel?.();
    setHow(h);
  };

  if (vault)
    return (
      <>
        <h2>Print your recovery sheet</h2>
        <Sheet words={words} action="Continue to Arm" onDone={() => setMeta({ root: toHex(sheetKey(words).root), stage: 2 })} />
      </>
    );

  const create = (e: FormEvent) => {
    e.preventDefault();
    if (!how) return;
    if (how === "password") {
      if (password.length < 10) return setProblem("Use at least 10 characters.");
      if (password !== again) return setProblem("The two passwords differ.");
    }
    setProblem("");
    void run(how === "password" ? "Deriving your keys" : "Asking for a passkey", () => chain.genesis(how === "password" ? { password } : { passkey: how }));
  };
  return (
    <>
      <h2>Create your post-quantum key</h2>
      <p>An ML-DSA-65 key is made in this browser. It never leaves it unencrypted.</p>
      <form onSubmit={create}>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0, gap: 12 }}>
          <legend>What should unlock it?</legend>
          <label className="check">
            <input type="radio" name="lock" checked={how === "device"} onChange={() => pick("device")} />
            <span>This device<br /><span className="small">A passkey with the face, fingerprint or PIN that unlocks this device.</span></span>
          </label>
          <label className="check">
            <input type="radio" name="lock" checked={how === "phone"} onChange={() => pick("phone")} />
            <span>Your phone<br /><span className="small">A passkey with your phone's face or fingerprint. You scan a QR code. Both devices need Bluetooth on.</span></span>
          </label>
          <label className="check">
            <input type="radio" name="lock" checked={how === "password"} onChange={() => pick("password")} />
            <span>A password<br /><span className="small">Works in every browser. The keys are encrypted with it.</span></span>
          </label>
        </fieldset>
        {how === "password" && (
          <>
            <div className="field">
              <label htmlFor="pw">Password</label>
              <input id="pw" className="in" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="pw2">The same password again</label>
              <input id="pw2" className="in" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
            </div>
          </>
        )}
        {problem && <p className="note bad" role="alert">{problem}</p>}
        <Status />
        <div className="row"><button type="submit" className="btn solid" disabled={!!busy}>{how === "phone" ? "Create with my phone" : how === "device" ? "Create with this device" : "Create my keys"}</button></div>
      </form>
    </>
  );
}

const YEARS = [2028, 2029, 2030, 2031];

export function ArmStep() {
  const { busy } = useStore();
  const [allowance, setAllowance] = useState("100");
  const [year, setYear] = useState("2030");
  const [rehearsal, setRehearsal] = useState(true);
  const [members, setMembers] = useState("");
  const [threshold, setThreshold] = useState("1");
  const [problem, setProblem] = useState("");
  const arm = (e: FormEvent) => {
    e.preventDefault();
    const amount = parseXlm(allowance);
    if (!amount) return setProblem("The allowance must be a number of XLM above zero.");
    const guardians = parseGuardians(members, threshold);
    if (typeof guardians === "string") return setProblem(guardians);
    setProblem("");
    void run("Preparing", () => chain.arm({ allowance: amount, sunsetYear: year ? Number(year) : undefined, rehearsal, guardians }));
  };
  return (
    <>
      <h2>Commit today</h2>
      <p>One transaction deploys your account and commits the hash of your ML-DSA key, while your signature still proves it is you.</p>
      <form onSubmit={arm}>
        <div className="field">
          <label htmlFor="allow">What Ed25519 alone may spend per day, in XLM</label>
          <input id="allow" className="in" inputMode="decimal" value={allowance} onChange={(e) => setAllowance(e.target.value)} />
          <p className="small">This is the most a quantum attacker could take in a day before the lockdown.</p>
        </div>
        <div className="field">
          <label htmlFor="sunset">Retire Ed25519 by itself on January 1st</label>
          <select id="sunset" className="in" value={year} onChange={(e) => setYear(e.target.value)}>
            {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
            <option value="">Never, I'll decide</option>
          </select>
        </div>
        <label className="check">
          <input type="checkbox" checked={rehearsal} onChange={(e) => setRehearsal(e.target.checked)} />
          <span>Add a rehearsal canary<br /><span className="small">One more canary, marked SIMULATION, whose key is public. It lets you rehearse Q-Day on this account.</span></span>
        </label>
        <GuardianFields members={members} setMembers={setMembers} threshold={threshold} setThreshold={setThreshold} />
        {problem && <p className="note bad" role="alert">{problem}</p>}
        <Status />
        <div className="row"><button type="submit" className="btn solid" disabled={!!busy}>Arm my account</button></div>
      </form>
    </>
  );
}

export function parseGuardians(members: string, threshold: string): { members: string[]; threshold: number } | string {
  const list = members.split(/[\s,]+/).filter(Boolean);
  if (list.length === 0) return { members: [], threshold: 0 };
  const bad = list.find((m) => !chain.validRecipient(m));
  if (bad) return `"${bad.slice(0, 12)}…" is not a Stellar address.`;
  if (new Set(list).size !== list.length) return "A guardian is listed twice.";
  const n = Number(threshold);
  if (!Number.isInteger(n) || n < 1 || n > list.length) return `The number that must agree has to be between 1 and ${list.length}.`;
  return { members: list, threshold: n };
}
export function GuardianFields(p: { members: string; setMembers(s: string): void; threshold: string; setThreshold(s: string): void }) {
  return (
    <details>
      <summary className="link" style={{ display: "inline-flex" }}>Guardians (optional)</summary>
      <div className="group" style={{ paddingTop: 14 }}>
        <p className="small">Guardians can give the account a new key if you lose yours. You get 3 days to veto. Other QuantaSwitch accounts work best, because G addresses stop counting once Ed25519 is broken.</p>
        <div className="field">
          <label htmlFor="guard">Their addresses, one per line</label>
          <textarea id="guard" className="in" rows={3} spellCheck={false} value={p.members} onChange={(e) => p.setMembers(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="quorum">How many must agree</label>
          <input id="quorum" className="in" inputMode="numeric" value={p.threshold} onChange={(e) => p.setThreshold(e.target.value)} />
        </div>
      </div>
    </details>
  );
}

/** Horizon writes 9998.0000000. */
const tidy = (amount: string): string => xlm(parseXlm(amount) ?? 0n);

export function MoveStep() {
  const { meta, busy } = useStore();
  const [plan, setPlan] = useState<Plan>();
  const look = () => run("Working out what can move", async () => setPlan(await chain.plan()));
  // Arming may still be finishing when this step appears, and only one action runs at a time.
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (asked || busy || !meta.source) return;
    setAsked(true);
    void look();
  }, [asked, busy]);
  const later = () => {
    log({ text: "Move skipped" });
    setMeta({ stage: 4 });
  };
  const blocked = plan?.steps.filter((s) => s.kind === "manual") ?? [];

  return (
    <>
      <h2>Your account is armed</h2>
      {meta.account && <Id id={meta.account} />}
      {meta.source?.kind === "freighter" && <WalletLine address={meta.source.address} />}
      {!meta.source && <p>It is empty. Friendbot can fill it with 1,000 test XLM.</p>}
      {plan && (
        <>
          <p>{blocked.length ? "Do these first. The rest can move afterwards." : "This is what will move out of the old account:"}</p>
          <ul className="steps">{(blocked.length ? blocked : plan.steps).map((s) => <li key={s.text}>{s.text.replaceAll(plan.to, "your new account").replace(/\d+\.\d{7}/g, tidy)}</li>)}</ul>
          <p className="small">{tidy(plan.leftover.xlm)} XLM stays behind: {plan.leftover.reason}.</p>
        </>
      )}
      <Status />
      <div className="row">
        {!meta.source && <button type="button" className="btn solid" disabled={!!busy} onClick={() => run("Funding", chain.fundFromFriendbot)}>Add 1,000 test XLM</button>}
        {plan && !blocked.length && <button type="button" className="btn solid" disabled={!!busy} onClick={() => run("Moving your balances", () => chain.move(plan))}>Move everything</button>}
        {meta.source && (!plan || blocked.length > 0) && <button type="button" className="btn solid" disabled={!!busy} onClick={look}>Check again</button>}
        <button type="button" className="link small" disabled={!!busy} onClick={later}>Do this later</button>
      </div>
    </>
  );
}
