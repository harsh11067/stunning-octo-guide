import proof from "../../../proof.json";
import { PHASES } from "../story/copy.ts";
import { Page, type PageProps } from "./Page.tsx";

const cpu = (id: string) => {
  const r = proof.rows.find((x) => x.id === id);
  return r && "cpu" in r && r.cpu ? `${(r.cpu / 1e6).toFixed(1)} million` : "";
};
const PARTS = [["breaks", "What breaks"], ["race", "The race"], ["phases-table", "The phases"], ["keys", "Three keys"], ["cost", "What it costs"], ["limits-list", "The limits"], ["words", "Words"]] as const;

export default function Learn({ look, ready }: PageProps) {
  const go = (id: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    const el = document.getElementById(id);
    el?.scrollIntoView();
    el?.focus({ preventScroll: true });
  };
  return (
    <Page
      title="Why any of this" look={look} ready={ready} view={["race", 0.35]}
      lead="What a quantum computer would do to a Stellar account, how this project answers it, and where the answer stops."
    >
      <nav className="tabs" aria-label="On this page">
        {PARTS.map(([id, name]) => <a key={id} href={`#/learn/${id}`} className="tab" onClick={go(id)}>{name}</a>)}
      </nav>

      <section className="panel wide" id="breaks" tabIndex={-1}>
        <h2>What breaks, and what doesn't</h2>
        <p>An Ed25519 public key hides its secret behind one hard problem: undoing a multiplication on a curve. In 1994 Peter Shor described how a large quantum computer would solve it. No such computer exists today. Nobody can say when one will.</p>
        <p>On Ethereum an address is a hash of the key, so the key stays hidden until the first payment. On Stellar the address is the key.</p>
        <div className="scrollx">
          <table className="table">
            <thead><tr><th>Used for</th><th>Algorithm</th><th>Against a quantum computer</th></tr></thead>
            <tbody>
              <tr><td>Stellar accounts, fees, validators</td><td>Ed25519</td><td className="goldtext">Breaks</td></tr>
              <tr><td>Passkeys, phones, hardware keys</td><td>P-256</td><td className="goldtext">Breaks</td></tr>
              <tr><td>Many zero-knowledge proofs</td><td>BN254 and BLS12-381 pairings</td><td className="goldtext">Breaks</td></tr>
              <tr><td>Hashes and the recovery sheet</td><td>SHA-256</td><td>Holds, with half the security bits</td></tr>
              <tr><td>The new account key</td><td>ML-DSA (FIPS 204)</td><td>Believed to hold. It is a young standard.</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel wide" id="race" tabIndex={-1}>
        <h2>The race you can't win afterwards</h2>
        <p>Moving an account to a new key takes a signature from the old one. After the break, an attacker can make that signature too, and can install their own key before you install yours.</p>
        <p>So the new key has to be on the ledger while the old signature still means something. Arming an account does that. It costs one transaction and changes nothing about how you pay.</p>
        <p>From then on, replacing keys takes both of them. What a forger can still do is spend your daily allowance, until the account notices the canary.</p>
      </section>

      <section className="panel wide" id="phases-table" tabIndex={-1}>
        <h2>Four phases, one direction</h2>
        <div className="scrollx">
          <table className="table">
            <thead><tr><th>Phase</th><th>Everyday payments</th><th>Changing keys</th><th>A forged Ed25519 signature</th></tr></thead>
            <tbody>{PHASES.map((p) => <tr key={p.name}><td>{p.name}</td><td>{p.spend}</td><td>{p.admin}</td><td className="goldtext">{p.loss}</td></tr>)}</tbody>
          </table>
        </div>
        <p>An account can't go back. A lockdown is separate from the phases: when a canary trips, the sunset date comes or someone presses panic, Ed25519 is refused wherever the account stands.</p>
      </section>

      <section className="panel wide" id="keys" tabIndex={-1}>
        <h2>Three keys, three kinds of mathematics</h2>
        <dl className="stages wide">
          <dt>Ed25519</dt><dd>Curves. Small and fast, understood for decades, and the one that Shor's algorithm breaks.</dd>
          <dt>ML-DSA</dt><dd>Lattices. The standard that Stellar's Protocol 30 can verify inside a contract. This is the key that takes over.</dd>
          <dt>The sheet</dt><dd>Nothing but SHA-256. It is a one-time signature written down as 24 words, for the day that lattices fall too. Using it installs a new sheet in the same step, so it can't be used twice.</dd>
        </dl>
      </section>

      <section className="panel wide" id="cost" tabIndex={-1}>
        <h2>What it costs</h2>
        <div className="scrollx">
          <table className="table">
            <thead><tr><th>One payment signed with</th><th className="num">Public key</th><th className="num">Signature</th><th className="num">CPU instructions</th></tr></thead>
            <tbody>
              <tr><td>Ed25519</td><td className="num">32 bytes</td><td className="num">64 bytes</td><td className="num">{cpu("2")}</td></tr>
              <tr><td>ML-DSA-65</td><td className="num">1,952 bytes</td><td className="num">3,309 bytes</td><td className="num">{cpu("12a")}</td></tr>
            </tbody>
          </table>
        </div>
        <p>Both numbers come from payments on the <a href="#/proof">proof page</a>. A transaction may use 400 million instructions, so the check stays near 1% of the limit. The size is the real price.</p>
      </section>

      <section className="panel wide" id="limits-list" tabIndex={-1}>
        <h2>Where it stops</h2>
        <ul className="steps">
          <li>It protects your account's own signature. The transaction around it, the fee payer and Stellar's consensus still use Ed25519.</li>
          <li>A canary shows a break that happened in public. An attacker who keeps quiet may never trip it.</li>
          <li>An armed account can lose its daily allowance to a forger before the lockdown. The account page shows that number.</li>
          <li>ML-DSA may turn out weaker than hoped. That is why the recovery sheet doesn't use it.</li>
          <li>The contracts run on testnet only, and nobody has audited them.</li>
        </ul>
      </section>

      <section className="panel wide" id="words" tabIndex={-1}>
        <h2>Words</h2>
        <dl className="stages wide">
          <dt>Q-Day</dt><dd>The day someone can break Ed25519 in practice.</dd>
          <dt>Arm</dt><dd>To put the hash of your post-quantum key on the ledger, together with proof that you hold it.</dd>
          <dt>Canary</dt><dd>A contract with a bounty that only a broken curve can open.</dd>
          <dt>Allowance</dt><dd>What Ed25519 alone may spend per day in an armed account.</dd>
          <dt>Session</dt><dd>A short-lived key with a cap of its own. Losing it costs at most that cap.</dd>
          <dt>Guardian</dt><dd>Someone you chose who can help replace a lost key, together with others and after a wait.</dd>
        </dl>
        <p className="small">
          Sources: <a href="https://stellar.org/quantum-readiness" target="_blank" rel="noreferrer">Stellar's quantum readiness page</a>, <a href="https://csrc.nist.gov/pubs/fips/204/final" target="_blank" rel="noreferrer">FIPS 204 (ML-DSA)</a>, <a href="https://www.rfc-editor.org/rfc/rfc9380" target="_blank" rel="noreferrer">RFC 9380 (hashing to curves)</a>, <a href="https://arxiv.org/abs/quant-ph/9508027" target="_blank" rel="noreferrer">Shor's paper</a>.
        </p>
      </section>
    </Page>
  );
}
