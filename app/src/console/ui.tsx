import { type ReactNode, useState } from "react";
import { idUrl, short, txUrl } from "../lib/config.ts";
import { useStore } from "../lib/store.ts";

export const TxLink = ({ hash, children = "See transaction" }: { hash: string; children?: ReactNode }) => (
  <a href={txUrl(hash)} target="_blank" rel="noreferrer">{children}</a>
);

export function Id({ id, full = false }: { id: string; full?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(id);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <span className="row" style={{ gap: 14 }}>
      <a href={idUrl(id)} target="_blank" rel="noreferrer" className={full ? "mono full" : "mono"} title={id}>{full ? id : short(id)}</a>
      <button type="button" className="link small" style={{ minHeight: 30 }} onClick={copy}>{copied ? "Copied" : "Copy"}</button>
    </span>
  );
}

/** What is running, or what went wrong. Announced to screen readers. */
export function Status({ at }: { at?: string }) {
  const { busy, error, cancel, report, at: started } = useStore();
  if (started !== at) return null;
  return (
    <>
      <div aria-live="polite">
        {busy && <p className="note">{busy}…</p>}
        {error && !busy && <p className="note bad">{error}</p>}
      </div>
      {busy && cancel && <div><button type="button" className="link small" onClick={cancel}>Stop waiting</button></div>}
      {report && !busy && <Report lines={report} />}
    </>
  );
}

function Report({ lines }: { lines: string[] }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(lines.join("\n"));
    setCopied(true);
  };
  return (
    <details className="report">
      <summary>What was checked</summary>
      <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>
      <button type="button" className="link small" onClick={copy}>{copied ? "Copied" : "Copy report"}</button>
    </details>
  );
}

/** Shows new words, then asks for two of them back. */
export function Sheet({ words, onDone, action }: { words: string; onDone(): void; action: string }) {
  const list = words.split(" ");
  const [ask] = useState(() => {
    const a = Math.floor(Math.random() * 12);
    return [a, 12 + Math.floor(Math.random() * 12)] as const;
  });
  const [phase, setPhase] = useState<"show" | "check">("show");
  const [typed, setTyped] = useState(["", ""]);
  const [wrong, setWrong] = useState(false);
  if (phase === "show")
    return (
      <>
        <p>These 24 words are a one-time key built only on SHA-256. They replace a lost or broken ML-DSA key, once. They are never stored, here or anywhere.</p>
        <ol className="words" aria-label="Recovery words" data-testid="words">{list.map((w, i) => <li key={i}>{w}</li>)}</ol>
        <div className="sheet-print">
          <h2>QuantaSwitch recovery sheet (testnet)</h2>
          <p>One-time key. Use it on the account page under "Recovery sheet". Keep it offline.</p>
          <ol>{list.map((w, i) => <li key={i}>{w}</li>)}</ol>
        </div>
        <div className="row">
          <button type="button" className="btn solid" onClick={() => setPhase("check")}>I wrote them down</button>
          <button type="button" className="btn line" onClick={() => print()}>Print the sheet</button>
        </div>
      </>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ask.every((n, i) => typed[i]!.trim().toLowerCase() === list[n])) onDone();
        else setWrong(true);
      }}
    >
      <p>Type two of the words, to be sure they are on paper.</p>
      {ask.map((n, i) => (
        <div className="field" key={n}>
          <label htmlFor={`word-${i}`}>Word {n + 1}</label>
          <input id={`word-${i}`} className="in" autoComplete="off" spellCheck={false} value={typed[i]} onChange={(e) => setTyped(typed.map((t, k) => (k === i ? e.target.value : t)))} />
        </div>
      ))}
      {wrong && <p className="note bad" role="alert">Those don't match the sheet. Check the numbers and try again.</p>}
      <div className="row">
        <button type="submit" className="btn solid">{action}</button>
        <button type="button" className="btn line" onClick={() => setPhase("show")}>Show the words again</button>
      </div>
    </form>
  );
}
