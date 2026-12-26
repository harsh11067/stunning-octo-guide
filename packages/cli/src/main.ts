import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Horizon, executePlan, fromStroops, planMigration, scan, toStroops } from "@quantaswitch/radar";
import {
  type ArmParams,
  PHASES,
  PqKey,
  QuantaError,
  QuantaSwitch,
  type Signer,
  Sponsored,
  type TxResult,
  WotsKey,
  readAccounts,
  specs,
  signWith,
  toHex,
} from "@quantaswitch/sdk";
import { entropyToMnemonic, generateMnemonic, mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { Asset, Keypair, Networks, rpc, xdr } from "@stellar/stellar-sdk";
import { Wallet } from "./wallet.ts";

const HELP = `quanta: post-quantum accounts for Stellar (testnet)

  init [--classical]             create and fund an account, armed by default
  arm                            commit the post-quantum key of a --classical account
  status                         phase, lockdown, limits and quantum exposure
  spend <to> <xlm>               pay; --with classical|pq|hybrid|session:<id>
  session add --cap <xlm>        a capped key; --hours <n>, default 24
  session revoke <id>
  migrate begin | finalize       Armed → Hybrid → PostQuantum
  rotate                         replace the ML-DSA key
  panic | unpanic                refuse Ed25519 now, or allow it again
  guardians set <n> <C…,C…>      n-of-m guardians; --delay <ledgers>
  recover veto | exec
  recover breakglass             use the paper phrase, read from BREAKGLASS_PHRASE
  canary status | sync
  scan <address>                 how exposed is any G…, M…, C… or W… address?
  plan <G…> <C…>                 how to move a classic account; --execute with
                                 the G-account's secret in MIGRATE_SECRET

Options: --wallet <name> (default "main"), --sponsor <url>`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    wallet: { type: "string", default: "main" },
    sponsor: { type: "string" },
    classical: { type: "boolean", default: false },
    with: { type: "string" },
    cap: { type: "string" },
    hours: { type: "string", default: "24" },
    delay: { type: "string", default: "51840" },
    execute: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const DAY = 17_280;
const RPC_URL = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
const d = JSON.parse(readFileSync(new URL("../../../deployments.json", import.meta.url), "utf8"));
const horizon = new Horizon(process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org");

const need = (v: string | undefined, what: string): string => {
  if (!v) throw new Error(`missing ${what}. See: npm run quanta -- --help`);
  return v;
};
const amount = (v: string | undefined, what: string): bigint => {
  if (!/^\d+(\.\d{1,7})?$/.test(need(v, what))) throw new Error(`${what} must be a number with at most 7 decimals`);
  return toStroops(v!);
};
const count = (v: string | undefined, what: string): number => {
  if (!/^\d+$/.test(need(v, what))) throw new Error(`${what} must be a whole number`);
  return Number(v);
};
const done = (what: string, r: TxResult) =>
  console.log(`✔ ${what}\n  https://stellar.expert/explorer/testnet/tx/${r.hash}`);

async function client(payer: Keypair): Promise<QuantaSwitch> {
  if (!opt.sponsor) return QuantaSwitch.withFeeAccount(RPC_URL, Networks.TESTNET, payer);
  const submitter = await Sponsored.connect(opt.sponsor, Networks.TESTNET);
  return new QuantaSwitch({ server: new rpc.Server(RPC_URL), passphrase: Networks.TESTNET, submitter });
}

/** Shows a new break-glass phrase once and returns its on-chain root. */
function newBreakGlass(): Uint8Array {
  const phrase = generateMnemonic(wordlist, 256);
  console.log(`
  BREAK-GLASS PHRASE. Write it on paper now: it is not saved and not shown again.
  It replaces a lost ML-DSA key, once, even if lattice cryptography fails.

  ${phrase.split(" ").map((w, i) => `${i + 1}.${w}`).join(" ")}
`);
  return breakGlassKey(phrase).root;
}
function breakGlassKey(phrase: string): WotsKey {
  if (!validateMnemonic(phrase, wordlist)) throw new Error("that is not a valid 24-word phrase");
  const seed = mnemonicToEntropy(phrase, wordlist);
  if (seed.length !== 32 || entropyToMnemonic(seed, wordlist) !== phrase) throw new Error("that is not a valid 24-word phrase");
  return WotsKey.fromSeed(seed);
}

const armParams = (pq: PqKey): ArmParams => ({
  pq: pq.ref,
  breakglass_root: newBreakGlass(),
  canaries: [d.canary_ed25519, d.canary_p256],
  allowances: [{ token: d.native_token, per_period: 100_0000000n, period_ledgers: DAY }],
  guardians: { members: [], threshold: 0, delay_ledgers: 3 * DAY },
  min_hybrid_ledgers: 1,
});

/** The wallet's account, its live state, and the signer admin calls need. */
async function open() {
  const wallet = Wallet.open(opt.wallet);
  const qs = await client(wallet.payer);
  const acct = qs.account(wallet.account);
  const [[state], lockdown] = await Promise.all([
    readAccounts(qs.server, [wallet.account]),
    acct.view<{ tag: string }>("lockdown"),
  ]);
  if (!state) throw new Error(`${wallet.account} was not found. Testnet may have been reset.`);
  wallet.promote(state.pqHash);
  if (wallet.rescue && wallet.rescue.pq === state.pqHash) wallet.rescued();
  return { wallet, qs, acct, state, lockdown: lockdown.tag, admin: wallet.adminSigner(state.phase, lockdown.tag) };
}

async function init() {
  const wallet = Wallet.create(opt.wallet);
  await new rpc.Server(RPC_URL).fundAddress(wallet.payer.publicKey());
  const qs = await client(wallet.payer);
  const genesis = opt.classical
    ? { tag: "Classical" as const }
    : { tag: "Armed" as const, values: [armParams(wallet.pq)] as [ArmParams] };
  const cfg = { classical: wallet.classical.rawPublicKey(), genesis };
  const salt = crypto.getRandomValues(new Uint8Array(32));
  // Keys are on disk before the account that depends on them exists.
  wallet.account = await qs.factory(d.factory).predict(salt, cfg);
  wallet.save();
  done(`${wallet.account} created`, await qs.factory(d.factory).deploy(salt, cfg, opt.classical ? undefined : wallet.pq));
  const direct = QuantaSwitch.withFeeAccount(RPC_URL, Networks.TESTNET, wallet.payer);
  done("funded with 1,000 test XLM", await direct.transfer(d.native_token, wallet.payer.publicKey(), wallet.account, 1000_0000000n, wallet.payer));
}

async function status() {
  const { wallet, qs, acct, state, lockdown } = await open();
  const [risk, sessions, { sequence }, token] = await Promise.all([
    acct.view<{ token: string; now: bigint }[]>("quantum_at_risk"),
    acct.view<number[]>("sessions"),
    qs.server.getLatestLedger(),
    qs.server.getAssetBalance(wallet.account, Asset.native(), Networks.TESTNET),
  ]);
  console.log(`account    ${wallet.account}
balance    ${fromStroops(BigInt(token.balanceEntry?.amount ?? 0))} XLM
phase      ${PHASES[state.phase]}
lockdown   ${lockdown}
canaries   ${state.canaries.join(", ") || "none"}
sunset     ${state.sunset ? `ledger ${state.sunset} (${((state.sunset - sequence) / DAY).toFixed(0)} days)` : "none"}
sessions   ${sessions.join(", ") || "none"}
recovery   ${state.recovery ? `PENDING, executable from ledger ${state.recovery.executeAfter} (now ${sequence})` : "none"}
at risk    ${risk.map((r) => `${r.token === d.native_token ? `${fromStroops(r.now)} XLM` : `${r.now} of ${r.token}`} to a forged Ed25519 signature now`).join("; ") || (state.phase === 0 ? "EVERYTHING: not armed" : "nothing")}`);
}

async function spend(to: string | undefined, xlm: string | undefined) {
  const { wallet, qs, state, lockdown } = await open();
  const how = opt.with ?? (state.phase === 0 ? "classical" : state.phase === 2 && lockdown === "None" ? "hybrid" : "pq");
  let signer: Signer;
  if (how === "classical") signer = signWith.classical(wallet.classical);
  else if (how === "pq") signer = signWith.pq(wallet.pq);
  else if (how === "hybrid") signer = signWith.hybrid(wallet.classical, wallet.pq);
  else if (/^session:\d+$/.test(how)) signer = wallet.sessionSigner(Number(how.slice(8)));
  else throw new Error("--with must be classical, pq, hybrid or session:<id>");
  const n = amount(xlm, "<xlm>");
  done(`sent ${fromStroops(n)} XLM with ${how}`, await qs.transfer(d.native_token, wallet.account, need(to, "<to>"), n, signer));
}

async function main([cmd, a, b, c]: string[]) {
  switch (cmd === undefined || opt.help ? "help" : ["session", "migrate", "guardians", "recover", "canary"].includes(cmd) ? `${cmd} ${a}` : cmd) {
    case "help":
      return console.log(HELP);
    case "init":
      return init();
    case "status":
      return status();
    case "spend":
      return spend(a, b);
    case "arm": {
      const { wallet, acct } = await open();
      return done("armed", await acct.arm(armParams(wallet.pq), wallet.pq, signWith.classical(wallet.classical)));
    }
    case "session add": {
      const { wallet, qs, acct, admin } = await open();
      const key = Keypair.random();
      const { sequence } = await qs.server.getLatestLedger();
      const cap = amount(opt.cap, "--cap");
      const r = await acct.addSession(
        {
          key: { tag: "Ed25519", values: [key.rawPublicKey()] },
          limits: [{ token: d.native_token, per_period: cap, period_ledgers: DAY }],
          expires_at: sequence + Math.ceil((count(opt.hours, "--hours") * DAY) / 24),
        },
        admin,
      );
      wallet.addSession(r.id, key);
      return done(`session ${r.id}: up to ${fromStroops(cap)} XLM a day for ${opt.hours} hours`, r);
    }
    case "session revoke": {
      const { acct, admin } = await open();
      return done(`session ${b} revoked`, await acct.call("revoke_session", { id: count(b, "<id>") }, admin));
    }
    case "migrate begin": {
      const { acct, admin } = await open();
      return done("Hybrid: every spend now needs both keys", await acct.call("begin_migration", {}, admin));
    }
    case "migrate finalize": {
      const { acct, admin } = await open();
      return done("PostQuantum: the Ed25519 key is deleted", await acct.call("finalize_migration", {}, admin));
    }
    case "rotate": {
      const { wallet, acct, admin } = await open();
      const next = wallet.nextPq();
      const r = await acct.rotatePq(next, admin);
      wallet.promote(toHex(next.ref.pk_hash));
      return done("ML-DSA key replaced, all sessions ended", r);
    }
    case "panic": {
      const { acct, admin } = await open();
      return done("locked down: Ed25519 is refused", await acct.call("panic_lockdown", {}, admin));
    }
    case "unpanic": {
      const { acct, admin } = await open();
      return done("lockdown lifted", await acct.call("lift_owner_panic", {}, admin));
    }
    case "guardians set": {
      const { acct, admin } = await open();
      const members = need(c, "<C…,C…>").split(",");
      const guardians = { members, threshold: count(b, "<n>"), delay_ledgers: count(opt.delay, "--delay") };
      return done(`${b} of ${members.length} guardians`, await acct.call("set_guardians", { guardians }, admin));
    }
    case "recover veto": {
      const { acct, admin } = await open();
      return done("recovery vetoed", await acct.call("recovery_veto", {}, admin));
    }
    case "recover exec": {
      const { acct } = await open();
      return done("recovery executed", await acct.recoveryExecute());
    }
    case "recover breakglass": {
      const { wallet, acct } = await open();
      const { qs } = acct;
      const next = wallet.nextPq();
      if (!wallet.rescue) {
        const old = breakGlassKey(need(process.env.BREAKGLASS_PHRASE, "BREAKGLASS_PHRASE").trim().replace(/\s+/g, " "));
        const { breakglass_root } = await acct.view<{ breakglass_root?: Uint8Array }>("config");
        // Before signing, because even a refused signature uses the phrase up.
        if (!breakglass_root || toHex(breakglass_root) !== toHex(old.root)) throw new Error("this phrase doesn't belong to the account's current sheet");
        const args = specs.account.funcArgsToScVals("breakglass_rotate", { new_pq: next.ref, new_root: newBreakGlass(), pop: acct.prove(next) });
        const { sequence } = await qs.server.getLatestLedger();
        const call = await qs.authorize(acct.id, "breakglass_rotate", args, { signers: { [acct.id]: signWith.breakGlass(old) }, validFor: DAY });
        wallet.rescue = { func: call.func.toXdr("base64"), auth: call.auth.map((e) => e.toXdr("base64")), until: sequence + DAY, pq: toHex(next.ref.pk_hash) };
      } else console.log("The old phrase has signed already, so the same call is sent again. The new phrase is the one shown then.");
      const signed = wallet.rescue!;
      if ((await qs.server.getLatestLedger()).sequence > signed.until)
        throw new Error("the signed rescue expired before it landed. Its phrase must not sign again: commit a new one with your ML-DSA key");
      const r = await qs.submitter.submit({ func: xdr.HostFunction.fromXdr(signed.func, "base64"), auth: signed.auth.map((e) => xdr.SorobanAuthorizationEntry.fromXdr(e, "base64")) });
      wallet.promote(toHex(next.ref.pk_hash));
      wallet.rescued();
      return done("new ML-DSA key installed. The old phrase is spent; keep the new one", r);
    }
    case "canary status": {
      const qs = QuantaSwitch.withFeeAccount(RPC_URL, Networks.TESTNET, Keypair.random());
      for (const [curve, id] of [["Ed25519", d.canary_ed25519], ["P-256", d.canary_p256]] as const) {
        const canary = qs.canary(id);
        const [tripped, { bounty }] = await Promise.all([
          canary.view<boolean>("is_tripped"),
          canary.view<{ bounty: bigint }>("info"),
        ]);
        console.log(`${id}  ${tripped ? `TRIPPED: ${curve} is broken` : `${curve} alive`}, bounty ${fromStroops(bounty)} XLM`);
      }
      return;
    }
    case "canary sync": {
      const { acct } = await open();
      return done("canaries checked", await acct.syncCanaries());
    }
    case "scan": {
      const qs = QuantaSwitch.withFeeAccount(RPC_URL, Networks.TESTNET, Keypair.random());
      const r = await scan(need(a, "<address>"), { horizon, qs, accountWasm: d.wasm.account });
      console.log(`${r.verdict}\n${r.reasons.map((x) => `  ${x}`).join("\n")}`);
      for (const x of r.classic?.balances ?? []) console.log(`  holds ${x.amount} ${x.asset}`);
      if (r.quanta) console.log(`  phase ${r.quanta.phase_name}, lockdown ${r.quanta.effective_lockdown}`);
      return;
    }
    case "plan": {
      const key = opt.execute ? Keypair.fromSecret(need(process.env.MIGRATE_SECRET, "MIGRATE_SECRET")) : Keypair.random();
      const qs = QuantaSwitch.withFeeAccount(RPC_URL, Networks.TESTNET, key);
      const plan = await planMigration(need(a, "<G…>"), need(b, "<C…>"), { horizon, qs, accountWasm: d.wasm.account });
      plan.steps.forEach((s, i) => console.log(`${i + 1}. ${s.kind === "manual" ? "[by hand] " : ""}${s.text}`));
      console.log(`Left behind: ${plan.leftover.xlm} XLM (${plan.leftover.reason})`);
      if (!opt.execute) return;
      if (plan.steps.some((s) => s.kind === "manual")) throw new Error("finish the steps marked [by hand] first, then run this again");
      return executePlan(plan, qs, (s, hash) => done(s.text, { hash } as TxResult));
    }
    default:
      throw new Error(`unknown command. See: npm run quanta -- --help`);
  }
}

try {
  await main(positionals);
} catch (e) {
  console.error(e instanceof QuantaError ? `✘ refused: ${e.code === "Unknown" ? e.detail.split("\n")[0] : e.code}` : `✘ ${(e as Error).message}`);
  process.exitCode = 1;
}
