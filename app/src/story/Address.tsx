import type { ScanResult } from "@quantaswitch/radar/scan";
import { type FormEvent, useState } from "react";
import { encodeG, looksSecret, readAddress } from "./strkey.ts";

type Check = "idle" | "loading" | { failed: string } | ScanResult;

export function Address({ onRead }: { onRead(hex: string): void }) {
  const [text, setText] = useState("");
  const [hex, setHex] = useState("");
  const [problem, setProblem] = useState("");
  const [check, setCheck] = useState<Check>("idle");

  const read = (raw: string) => {
    const r = readAddress(raw);
    setCheck("idle");
    if ("problem" in r) {
      setText(r.clear ? "" : raw);
      setHex("");
      setProblem(r.problem);
      return;
    }
    setText(r.address);
    setHex(r.hex);
    setProblem("");
    onRead(r.hex);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    read(text);
  };
  const lookUp = async () => {
    setCheck("loading");
    try {
      const { scan } = await import("../lib/account.ts");
      setCheck(await scan(text));
    } catch {
      setCheck({ failed: "Testnet can't be reached right now. Try again." });
    }
  };

  return (
    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="field">
        <label htmlFor="qs-addr">Stellar address</label>
        <input
          id="qs-addr" className="in" type="text" value={text} placeholder="G…" autoComplete="off" autoCapitalize="characters" spellCheck={false} aria-describedby="qs-msg"
          onChange={(e) => (looksSecret(e.target.value) ? read(e.target.value) : setText(e.target.value))}
        />
      </div>
      <div className="row">
        <button type="submit" className="btn solid">Decode address</button>
        <button type="button" className="btn line" onClick={() => read(encodeG(crypto.getRandomValues(new Uint8Array(32))))}>Use a random sample</button>
      </div>
      <div id="qs-msg" aria-live="polite" style={{ minHeight: 150, fontSize: 16, display: "flex", flexDirection: "column", gap: 8 }}>
        {!hex && <span style={{ color: problem ? "var(--gold)" : "var(--soft)" }}>{problem || "Decoded in your browser. Nothing is sent anywhere."}</span>}
        {hex && (
          <>
            <span>Your 32-byte public key. Shor's algorithm starts here.</span>
            <code className="mono" style={{ color: "#d9caff" }}>{hex.match(/.{8}/g)!.join(" ")}</code>
            <Verdict check={check} lookUp={lookUp} />
          </>
        )}
      </div>
    </form>
  );
}

function Verdict({ check, lookUp }: { check: Check; lookUp(): void }) {
  if (check === "idle" || check === "loading")
    return (
      <div>
        <button type="button" className="link" disabled={check === "loading"} onClick={lookUp}>
          {check === "loading" ? "Asking testnet…" : "Look this address up on testnet"}
        </button>
      </div>
    );
  if ("failed" in check) return <span>{check.failed}</span>;
  if (check.verdict === "NOT_FOUND") return <span>No testnet account has this address. The key is public either way.</span>;
  return (
    <span>
      <span className="goldtext">{check.verdict === "EXPOSED" ? "Exposed on testnet. " : "Needs a closer look. "}</span>
      {check.reasons[0]}
      {check.classic?.balances.length ? ` It holds ${check.classic.balances.slice(0, 3).map((b) => `${Number(b.amount).toLocaleString("en-US")} ${b.asset.split(":")[0]}`).join(", ")}.` : ""}
    </span>
  );
}
