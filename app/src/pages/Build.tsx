import { useState } from "react";
import { Id } from "../console/ui.tsx";
import { d } from "../lib/config.ts";
import accountCode from "../snippets/account.ts?raw";
import canaryCode from "../snippets/canary.rs?raw";
import ozCode from "../snippets/openzeppelin.ts?raw";
import { Choice, Copy, Page, type PageProps } from "./Page.tsx";

const REPO = "https://github.com/harsh11067/stunning-octo-guide";
/** The snippets are real files, checked and run. Only this path differs. */
const fromRoot = (code: string) => code.replaceAll("../../../", "./").trim();

const CLI = `git clone ${REPO}.git quantaswitch
cd quantaswitch && npm ci

npm run quanta -- init                       # a new account, armed with ML-DSA-65
npm run quanta -- status
npm run quanta -- canary status              # both real canaries
npm run quanta -- scan <any Stellar address>
npm run quanta -- migrate begin
npm run quanta -- migrate finalize           # deletes the Ed25519 key`;

const TABS = [["sdk", "TypeScript"], ["oz", "OpenZeppelin"], ["canary", "Your own contract"], ["cli", "Command line"]] as const;
const CODE = {
  sdk: { code: fromRoot(accountCode), title: "Arm an account and switch it", text: "The whole life of an account in one file. It funds itself from Friendbot, so it runs as it is. Save it in the repository's root and start it with npx tsx." },
  oz: { code: fromRoot(ozCode), title: "Protect an OpenZeppelin account", text: "Two small contracts plug into OpenZeppelin's smart accounts: a verifier for ML-DSA signatures and a policy that watches the canaries. The account's own code stays untouched. Install the policy on every rule that a classical key can satisfy, because an attacker picks the weakest." },
  canary: { code: canaryCode.trim(), title: "Ask the canary from your contract", text: "Any Soroban contract can read a canary. Decide beforehand what should stop when it trips: withdrawals, upgrades, or every Ed25519 signature." },
  cli: { code: CLI, title: "Try it from a terminal", text: "Needs Node 22.13 or newer. No secrets, no wallet. Keys for testnet are kept in .quanta/, readable only by you." },
};

export default function Build({ look, ready }: PageProps) {
  const [tab, setTab] = useState<keyof typeof CODE>("sdk");
  const { code, title, text } = CODE[tab];
  return (
    <Page
      title="Build on it" look={look} ready={ready} view={["ceremony", 0.12]}
      lead="The canary is public infrastructure: no owner, no fee, no permission to ask for. Use it alone, or take the whole account."
    >
      <section className="panel wide" aria-label="Code">
        <Choice label="What are you building with?" options={TABS} value={tab} onChange={setTab} />
        <h2>{title}</h2>
        <p>{text}</p>
        <pre className="code tall" tabIndex={0} aria-label={title}>{code}</pre>
        <div className="row">
          <Copy text={code}>Copy the code</Copy>
          <a href={REPO} target="_blank" rel="noreferrer" className="link small">Open the repository</a>
        </div>
        {tab !== "cli" && tab !== "canary" && <p className="small">The packages aren't on npm yet. Clone the repository and run <code className="mono">npm ci</code>.</p>}
      </section>
      <div className="cols">
        <section className="panel">
          <h2>On testnet</h2>
          <dl className="facts" data-testid="contracts">
            {([
              ["Account factory", d.factory], ["Ed25519 canary", d.canary_ed25519], ["P-256 canary", d.canary_p256],
              ["ML-DSA verifier", d.mldsa_verifier], ["Canary policy", d.canary_policy],
            ] as const).map(([name, id]) => (
              <div key={id} style={{ display: "contents" }}><dt>{name}</dt><dd><Id id={id} /></dd></div>
            ))}
          </dl>
          <p className="small">None of them can be upgraded, paused or closed by anyone. Testnet is reset now and then, and the addresses change with it.</p>
        </section>
        <section className="panel">
          <h2>Around the contracts</h2>
          <dl className="stages">
            <dt>Sponsor</dt><dd>Pays the fees, so that a user holds no Ed25519 key at all. <code className="mono">npm run sponsor</code></dd>
            <dt>Tower</dt><dd>Tells accounts about a tripped canary, keeps them from being archived, and alerts you when a recovery starts. <code className="mono">npm run watchtower</code></dd>
            <dt>Radar</dt><dd>The scanner and migration planner as an HTTP service. <code className="mono">npm run radar</code></dd>
          </dl>
          <p className="small">Anyone can run these. None of them can touch an account.</p>
        </section>
      </div>
    </Page>
  );
}
