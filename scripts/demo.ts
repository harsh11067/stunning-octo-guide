/**
 * The whole ceremony on testnet, attacks included. Every row is a transaction:
 * attacks are really submitted and must fail on chain with the exact error
 * named here. Writes proof.json. Needs no secrets and no local setup.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Account, Address, Keypair, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  type ArmParams,
  type AuthorizedCall,
  CANARY_ERRORS,
  PqKey,
  type QuantaAccount,
  type QuantaSwitch,
  POLICY_ERRORS,
  type Signer,
  type TxResult,
  WotsKey,
  buildTx,
  canaryPolicyParams,
  createContract,
  demoKey,
  demoP256,
  deploySimulationCanary,
  invocation,
  fromHex,
  landRefusal,
  ozEd25519,
  ozMlDsa,
  ozSign,
  ozSignerScVal,
  recoveryKey,
  sessionKey,
  signWith,
  specs,
  transferArgs,
  utf8,
} from "../packages/sdk/src/index.ts";
import { PASSPHRASE, XLM, explorer, freshClient, loadDeployments, server, waitForLedger } from "./lib.ts";

const d = loadDeployments();
const token = d.native_token;
const HOUR = 720;
const DELAY = 10; // the contract's minimum; real accounts should use days

interface Row {
  id: string;
  name: string;
  expect: "ok" | "fail";
  error?: string;
  tx: string;
  explorer: string;
  cpu?: number;
  fee_stroops?: string;
  tx_bytes?: number;
}
const rows: Row[] = [];
const canaries = [d.canary_ed25519, d.canary_p256];
const contracts: Record<string, string> = { factory: d.factory, canary_ed25519: d.canary_ed25519, canary_p256: d.canary_p256 };

const seed = () => crypto.getRandomValues(new Uint8Array(32));

function add(r: Row) {
  rows.push(r);
  const mark = r.expect === "ok" ? "\x1b[32m✔\x1b[0m" : `\x1b[31m✘ ${r.error}\x1b[0m`;
  console.log(`${r.id.padStart(4)}  ${r.name}  ${mark}\n      ${r.explorer}`);
}
const ok = (id: string, name: string, r: TxResult) =>
  add({ id, name, expect: "ok", tx: r.hash, explorer: explorer(r.hash), cpu: r.cpu, fee_stroops: `${r.fee}`, tx_bytes: r.bytes });
const refused = (id: string, name: string, r: { hash: string; error: string }) =>
  add({ id, name, expect: "fail", error: r.error, tx: r.hash, explorer: explorer(r.hash) });

/** One fee payer, one account, one line of the story. */
class Story {
  readonly qs: QuantaSwitch;
  readonly payer: Keypair;
  readonly ed = Keypair.random();
  pq = PqKey.random();
  readonly sheetSeed = seed();
  acct!: QuantaAccount;

  constructor(c: { qs: QuantaSwitch; payer: Keypair }) {
    this.qs = c.qs;
    this.payer = c.payer;
  }
  static async start() {
    return new Story(await freshClient());
  }

  async fails(id: string, name: string, error: string, call: AuthorizedCall, o: { names?: Map<number, string>; touches?: string[]; keys?: xdr.LedgerKey[] } = {}) {
    const touches = o.touches ?? [this.acct.id, ...canaries];
    refused(id, name, await landRefusal(server, PASSPHRASE, this.payer, call, { ...o, touches, expect: error }));
  }

  params(over: Partial<ArmParams> = {}): ArmParams {
    return {
      pq: this.pq.ref,
      breakglass_root: WotsKey.fromSeed(this.sheetSeed).root,
      canaries,
      allowances: [{ token, per_period: 100n * XLM, period_ledgers: HOUR }],
      guardians: { members: [], threshold: 0, delay_ledgers: DELAY },
      min_hybrid_ledgers: 1,
      ...over,
    };
  }
  /** Deploys straight into Armed and funds the account. */
  async deployArmed(over?: Partial<ArmParams>): Promise<TxResult> {
    const init = { classical: this.ed.rawPublicKey(), genesis: { tag: "Armed" as const, values: [this.params(over)] as [ArmParams] } };
    const r = await this.qs.factory(d.factory).deploy(seed(), init, this.pq);
    this.acct = r.account;
    await this.fund();
    return r;
  }
  fund() {
    return this.qs.transfer(token, this.payer.publicKey(), this.acct.id, 1_000n * XLM, this.payer);
  }
  get args() {
    return (n: bigint) => transferArgs(this.acct.id, this.payer.publicKey(), n * XLM);
  }
  spend(n: bigint, s: Signer) {
    return this.qs.invoke(token, "transfer", this.args(n), { signers: { [this.acct.id]: s } });
  }
  signSpend(n: bigint, s: Signer) {
    return this.qs.authorize(token, "transfer", this.args(n), { signers: { [this.acct.id]: s } });
  }
  signAdmin(fn: string, args: object, s: Signer) {
    return this.qs.authorize(this.acct.id, fn, specs.account.funcArgsToScVals(fn, args), { signers: { [this.acct.id]: s } });
  }
  get c() {
    return signWith.classical(this.ed);
  }
  get p() {
    return signWith.pq(this.pq);
  }
  get cp() {
    return signWith.hybrid(this.ed, this.pq);
  }
}

/** Last ledger in which a signed call is good. */
const expiryOf = ({ auth: [entry] }: AuthorizedCall): number => {
  const c = entry!.credentials;
  if (c.type === "sorobanCredentialsAddressV2") return c.addressV2.signatureExpirationLedger;
  if (c.type === "sorobanCredentialsAddress") return c.address.signatureExpirationLedger;
  throw new Error("this call has no expiry");
};

/** Rows 1–12: Classical → Armed → Hybrid → PostQuantum. */
async function ceremony() {
  const s = await Story.start();
  const init = { classical: s.ed.rawPublicKey(), genesis: { tag: "Classical" as const } };
  const dep = await s.qs.factory(d.factory).deploy(seed(), init);
  s.acct = dep.account;
  contracts.example_account = s.acct.id;
  ok("1", "deploy via factory at the predicted address", dep);
  await s.fund();
  ok("2", "Classical: Ed25519 spends 10 XLM", await s.spend(10n, s.c));

  const latest = (await server.getLatestLedger()).sequence;
  const until2030 = Math.floor((Date.UTC(2030, 0, 1) - Date.now()) / 5_000);
  const params = s.params({ classical_sunset: latest + until2030 });
  ok("3", "ARM: commit ML-DSA-65 key with proof of possession, both canaries, sunset 2030", await s.acct.arm(params, s.pq, s.c));

  const thief = PqKey.random();
  const steal = await s.signAdmin("rotate_pq", { new: thief.ref, pop: s.acct.prove(thief) }, s.c);
  await s.fails("4", "Armed: forged Ed25519 tries to replace the PQ key", "InsufficientSignature", steal);
  await s.fails("5", "Armed: Ed25519 spends above its allowance", "AllowanceExceeded", await s.signSpend(101n, s.c));

  const key = Keypair.random();
  const { sequence } = await server.getLatestLedger();
  const sess = await s.acct.addSession(
    {
      key: { tag: "Ed25519", values: [key.rawPublicKey()] },
      limits: [{ token, per_period: 5n * XLM, period_ledgers: HOUR }],
      expires_at: sequence + HOUR,
    },
    s.cp,
  );
  const session = signWith.session(sess.id, key);
  ok("6a", "add a session key capped at 5 XLM per hour", sess);
  ok("6", "session key spends 5 XLM within its cap", await s.spend(5n, session));
  await s.fails("7", "session key exceeds its cap", "SessionCapExceeded", await s.signSpend(1n, session), { keys: [sessionKey(s.acct.id, sess.id)] });

  ok("8", "begin migration with Ed25519 + ML-DSA → Hybrid", await s.acct.call("begin_migration", {}, s.cp));
  await s.fails("9", "Hybrid: Ed25519 alone tries to spend", "InsufficientSignature", await s.signSpend(1n, s.c));
  ok("9b", "Hybrid: Ed25519 + ML-DSA spend", await s.spend(1n, s.cp));
  ok("10", "finalize → PostQuantum, Ed25519 key deleted on chain", await s.acct.call("finalize_migration", {}, s.cp));
  await s.fails("11", "the old Ed25519 key signs a fresh transfer", "NoClassicalKey", await s.signSpend(1n, s.c));

  const call = await s.signSpend(1n, s.p);
  ok("12a", "PostQuantum: ML-DSA-65 spends 1 XLM", await s.qs.submitter.submit(call));
  await s.fails("12", "replay of that exact signed authorization", "NonceUsed", call);

  const late = await s.qs.authorize(token, "transfer", s.args(1n), { signers: { [s.acct.id]: s.p }, validFor: 2 });
  await waitForLedger(expiryOf(late) + 1);
  await s.fails("12b", "a genuine signature that was never used, after it expired", "AuthorizationExpired", late);
}

/** Rows 13–14: post-quantum guardians, the veto and the delay. */
async function guardians() {
  const [s, g1, g2] = await Promise.all([Story.start(), Story.start(), Story.start()]);
  await Promise.all([g1.deployArmed(), g2.deployArmed()]);
  const members = [g1.acct.id, g2.acct.id];
  await s.deployArmed({ guardians: { members, threshold: 2, delay_ledgers: DELAY } });
  const approve = { [g1.acct.id]: g1.p, [g2.acct.id]: g2.p };

  ok("13a", "2 of 2 post-quantum guardians start a recovery", await s.acct.recoveryInitiate(PqKey.random(), approve));
  ok("13b", "the owner vetoes it", await s.acct.call("recovery_veto", {}, s.cp));
  const rescued = PqKey.random();
  const r = await s.acct.recoveryInitiate(rescued, approve);
  ok("14a", "guardians start a second recovery", r);
  const early = { func: invocation(s.acct.id, "recovery_execute", []), auth: [] };
  await s.fails("14b", "executing before the delay has passed", "RecoveryNotReady", early, { keys: [recoveryKey(s.acct.id)] });
  const pending = await s.acct.view<{ execute_after: number }>("recovery");
  await waitForLedger(pending.execute_after);
  ok("14", "anyone executes it after the delay", await s.acct.recoveryExecute());
  s.pq = rescued;
  ok("14c", "the recovered key spends", await s.spend(1n, s.p));
}

/** Rows 15–17: a SIMULATION canary, whose key is public on purpose. */
async function canaryTrip() {
  const s = await Story.start();
  const { canary } = await deploySimulationCanary(s.qs, d.wasm.canary, token);
  contracts.demo_canary_SIMULATION = canary.id;
  await canary.fund(s.payer.publicKey(), 10n * XLM, s.payer);
  await s.deployArmed({ canaries: [...canaries, canary.id] });
  ok("15a", "Armed: Ed25519 works while the canary is alive", await s.spend(1n, s.c));

  const claimant = Keypair.random().publicKey();
  const finder = s.payer.publicKey();
  const sig = demoKey().sign(await canary.messageFor(finder));
  const copied = { func: invocation(canary.id, "trip", specs.canary.funcArgsToScVals("trip", { claimant, sig })), auth: [] };
  await s.fails("17", "front-runner submits a copied canary signature", "InvalidSignature", copied, { names: CANARY_ERRORS, touches: [canary.id] });
  ok("15b", "SIMULATION canary trips and pays its bounty", await canary.trip(finder, sig));
  ok("15", "sync_canaries (permissionless) → LOCKDOWN", await s.acct.syncCanaries());
  await s.fails("16", "Ed25519 spend after lockdown", "LockedDown", await s.signSpend(1n, s.c), { touches: [s.acct.id, ...canaries, canary.id] });
  ok("16b", "ML-DSA still controls the account", await s.spend(500n, s.p));
}

/** Row 18: the printed hash-based sheet works exactly once. */
async function breakGlass() {
  const s = await Story.start();
  await s.deployArmed();
  const next = WotsKey.fromSeed(seed());
  const fresh = PqKey.random();
  const used = await s.acct.breakglassRotate(fresh, next.root, signWith.breakGlass(WotsKey.fromSeed(s.sheetSeed)));
  ok("18a", "break-glass: WOTS signature installs a new PQ key and sheet", used);
  s.pq = fresh;
  const thief = PqKey.random();
  const args = { new_pq: thief.ref, new_root: WotsKey.fromSeed(seed()).root, pop: s.acct.prove(thief) };
  const again = await s.signAdmin("breakglass_rotate", args, signWith.breakGlass(WotsKey.fromSeed(s.sheetSeed)));
  await s.fails("18", "the same sheet is used a second time", "BreakGlassInvalid", again);
}

/**
 * Rows 19–20: an unmodified OpenZeppelin account with an ML-DSA signer and the
 * canary policy. Its SIMULATION canary uses P-256, the curve of passkeys.
 */
async function openZeppelin() {
  const { qs, payer } = await freshClient();
  const { canary } = await deploySimulationCanary(qs, d.wasm.canary, token, demoP256.publicKey());
  const ed = ozEd25519(d.oz_ed25519_verifier, Keypair.random());
  const pq = ozMlDsa(d.mldsa_verifier, PqKey.random());
  const policy = canaryPolicyParams({ canaries: [...canaries, canary.id], pq_verifiers: [d.mldsa_verifier], threshold: 1, pq_threshold: 1 });
  const created = await createContract(qs, fromHex(d.wasm.oz_account), [
    xdr.ScVal.scvVec([ed, pq].map(ozSignerScVal)),
    xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: Address.fromString(d.canary_policy).toScVal(), val: policy })]),
  ]);
  const id: string = scValToNative(created.value!);
  contracts.example_openzeppelin_account = id;
  contracts.demo_canary_p256_SIMULATION = canary.id;
  ok("19a", "deploy a stock OpenZeppelin account with Ed25519, ML-DSA and the canary policy", created);
  await qs.transfer(token, payer.publicKey(), id, 100n * XLM, payer);

  const RULE = 0; // the only rule the account has
  const spend = (by: typeof ed) => qs.authorize(token, "transfer", transferArgs(id, payer.publicKey(), XLM), { signers: { [id]: ozSign(id, [RULE], [by]) } });
  ok("19b", "OpenZeppelin account: Ed25519 spends while the canaries are alive", await qs.submitter.submit(await spend(ed)));

  const finder = payer.publicKey();
  ok("19c", "SIMULATION canary on P-256 trips", await canary.trip(finder, demoP256.sign(await canary.messageFor(finder))));

  // The policy is reached through the account, so a recorded call doesn't show
  // what it reads. The post-quantum signature reads the same entries.
  const good = await spend(pq);
  const sim = await server.simulateTransaction(buildTx(new Account(finder, "0"), PASSPHRASE, good), undefined, "enforce");
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error("the post-quantum signer was refused");
  const r = await landRefusal(server, PASSPHRASE, payer, await spend(ed), {
    names: POLICY_ERRORS,
    touches: [d.oz_ed25519_verifier],
    keys: sim.transactionData.getReadOnly(),
    expect: "PostQuantumRequired",
  });
  refused("19", "OpenZeppelin account: Ed25519 spends after the trip", r);
  ok("20", "OpenZeppelin account: ML-DSA still spends", await qs.submitter.submit(good));
}

const results = await Promise.allSettled([ceremony(), guardians(), canaryTrip(), breakGlass(), openZeppelin()]);
const failed = results.filter((r) => r.status === "rejected");
failed.forEach((r) => console.error(r.reason));

rows.sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
if (failed.length === 0) {
  const file = new URL("../proof.json", import.meta.url);
  // demo:v2 and the lab write parts of this file too, and those stay as they are.
  const others = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as object) : {};
  const proof = { ...others, network: "testnet", passphrase: PASSPHRASE, generated_at: new Date().toISOString(), contracts, rows };
  writeFileSync(file, `${JSON.stringify(proof, null, 2)}\n`);
}
console.log(`\n${rows.length} transactions, ${rows.filter((r) => r.expect === "fail").length} of them attacks that failed as required.`);
if (failed.length > 0) {
  console.error(`${failed.length} of ${results.length} stories did NOT complete. proof.json was not written.`);
  process.exit(1);
}
