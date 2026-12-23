/**
 * The whole ceremony on testnet, attacks included. Every row is a transaction:
 * attacks are really submitted and must fail on chain with the exact error
 * named here. Writes proof.json. Needs no secrets and no local setup.
 */
import { writeFileSync } from "node:fs";
import { Address, Keypair, Operation, hash, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  ACCOUNT_ERRORS,
  type ArmParams,
  type AuthorizedCall,
  CANARY_ERRORS,
  PqKey,
  type QuantaAccount,
  type QuantaSwitch,
  type Signer,
  type TxResult,
  WotsKey,
  invocation,
  signWith,
  specs,
  transferArgs,
  utf8,
} from "../packages/sdk/src/index.ts";
import { PASSPHRASE, XLM, explorer, freshClient, landFailure, loadDeployments, server, waitForLedger } from "./lib.ts";
import { DEMO_STRING, numsPoint } from "./nums.ts";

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
const contracts: Record<string, string> = { factory: d.factory, canary_ed25519: d.canary_ed25519 };

const seed = () => crypto.getRandomValues(new Uint8Array(32));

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

  ok(id: string, name: string, r: TxResult) {
    this.#add({ id, name, expect: "ok", tx: r.hash, explorer: explorer(r.hash), cpu: r.cpu, fee_stroops: `${r.fee}`, tx_bytes: r.bytes });
  }
  async fails(id: string, name: string, error: string, call: AuthorizedCall, o: { names?: Map<number, string>; touches?: string[]; keys?: xdr.LedgerKey[] } = {}) {
    const touches = o.touches ?? [this.acct.id, d.canary_ed25519];
    const r = await landFailure(this.payer, call, error, o.names ?? ACCOUNT_ERRORS, touches, o.keys);
    this.#add({ id, name, expect: "fail", error: r.error, tx: r.hash, explorer: explorer(r.hash) });
  }
  #add(r: Row) {
    rows.push(r);
    const mark = r.expect === "ok" ? "\x1b[32m✔\x1b[0m" : `\x1b[31m✘ ${r.error}\x1b[0m`;
    console.log(`${r.id.padStart(4)}  ${r.name}  ${mark}\n      ${r.explorer}`);
  }

  params(over: Partial<ArmParams> = {}): ArmParams {
    return {
      pq: this.pq.ref,
      breakglass_root: WotsKey.fromSeed(this.sheetSeed).root,
      canaries: [d.canary_ed25519],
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

const sessionKey = (id: string, n: number) =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(id).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Session"), xdr.ScVal.scvU32(n)]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );

/** Rows 1–12: Classical → Armed → Hybrid → PostQuantum. */
async function ceremony() {
  const s = await Story.start();
  const init = { classical: s.ed.rawPublicKey(), genesis: { tag: "Classical" as const } };
  const dep = await s.qs.factory(d.factory).deploy(seed(), init);
  s.acct = dep.account;
  contracts.example_account = s.acct.id;
  s.ok("1", "deploy via factory at the predicted address", dep);
  await s.fund();
  s.ok("2", "Classical: Ed25519 spends 10 XLM", await s.spend(10n, s.c));

  const latest = (await server.getLatestLedger()).sequence;
  const until2030 = Math.floor((Date.UTC(2030, 0, 1) - Date.now()) / 5_000);
  const params = s.params({ classical_sunset: latest + until2030 });
  s.ok("3", "ARM: commit ML-DSA-65 key with proof of possession, canary, sunset 2030", await s.acct.arm(params, s.pq, s.c));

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
  s.ok("6a", "add a session key capped at 5 XLM per hour", sess);
  s.ok("6", "session key spends 5 XLM within its cap", await s.spend(5n, session));
  await s.fails("7", "session key exceeds its cap", "SessionCapExceeded", await s.signSpend(1n, session), { keys: [sessionKey(s.acct.id, sess.id)] });

  s.ok("8", "begin migration with Ed25519 + ML-DSA → Hybrid", await s.acct.call("begin_migration", {}, s.cp));
  await s.fails("9", "Hybrid: Ed25519 alone tries to spend", "InsufficientSignature", await s.signSpend(1n, s.c));
  s.ok("9b", "Hybrid: Ed25519 + ML-DSA spend", await s.spend(1n, s.cp));
  s.ok("10", "finalize → PostQuantum, Ed25519 key deleted on chain", await s.acct.call("finalize_migration", {}, s.cp));
  await s.fails("11", "the old Ed25519 key signs a fresh transfer", "NoClassicalKey", await s.signSpend(1n, s.c));

  const call = await s.signSpend(1n, s.p);
  s.ok("12a", "PostQuantum: ML-DSA-65 spends 1 XLM", await s.qs.submitter.submit(call));
  await s.fails("12", "replay of that exact signed authorization", "NonceUsed", call);
}

/** Rows 13–14: post-quantum guardians, the veto and the delay. */
async function guardians() {
  const [s, g1, g2] = await Promise.all([Story.start(), Story.start(), Story.start()]);
  await Promise.all([g1.deployArmed(), g2.deployArmed()]);
  const members = [g1.acct.id, g2.acct.id];
  await s.deployArmed({ guardians: { members, threshold: 2, delay_ledgers: DELAY } });
  const approve = { [g1.acct.id]: g1.p, [g2.acct.id]: g2.p };

  s.ok("13a", "2 of 2 post-quantum guardians start a recovery", await s.acct.recoveryInitiate(PqKey.random(), approve));
  s.ok("13b", "the owner vetoes it", await s.acct.call("recovery_veto", {}, s.cp));
  const rescued = PqKey.random();
  const r = await s.acct.recoveryInitiate(rescued, approve);
  s.ok("14a", "guardians start a second recovery", r);
  const early = { func: invocation(s.acct.id, "recovery_execute", []), auth: [] };
  const recoveryKey = xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(s.acct.id).toScAddress(),
      key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Recovery")]),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
  await s.fails("14b", "executing before the delay has passed", "RecoveryNotReady", early, { keys: [recoveryKey] });
  const pending = await s.acct.view<{ execute_after: number }>("recovery");
  await waitForLedger(pending.execute_after);
  s.ok("14", "anyone executes it after the delay", await s.acct.recoveryExecute());
  s.pq = rescued;
  s.ok("14c", "the recovered key spends", await s.spend(1n, s.p));
}

/** Rows 15–17: a SIMULATION canary, whose key is public on purpose. */
async function canaryTrip() {
  const s = await Story.start();
  const demoKey = Keypair.fromRawEd25519Seed(hash(utf8(DEMO_STRING)));
  const op = Operation.createCustomContract({
    address: Address.fromString(s.payer.publicKey()),
    wasmHash: Buffer.from(d.wasm.canary, "hex"),
    constructorArgs: specs.canary.funcArgsToScVals("__constructor", {
      target_pk: demoKey.rawPublicKey(),
      label: "SIMULATION",
      nums_msg: utf8(DEMO_STRING),
      bounty_token: token,
    }),
  });
  if (op.body.type !== "invokeHostFunction") throw new Error("unreachable");
  const created = await s.qs.submitter.submit({ func: op.body.invokeHostFunctionOp.hostFunction, auth: [] });
  const canary = s.qs.canary(scValToNative(created.value!));
  contracts.demo_canary_SIMULATION = canary.id;
  await canary.fund(s.payer.publicKey(), 10n * XLM, s.payer);
  await s.deployArmed({ canaries: [d.canary_ed25519, canary.id] });
  s.ok("15a", "Armed: Ed25519 works while the canary is alive", await s.spend(1n, s.c));

  const claimant = Keypair.random().publicKey();
  const finder = s.payer.publicKey();
  const sig = demoKey.sign(await canary.messageFor(finder));
  const copied = { func: invocation(canary.id, "trip", specs.canary.funcArgsToScVals("trip", { claimant, sig })), auth: [] };
  await s.fails("17", "front-runner submits a copied canary signature", "InvalidSignature", copied, { names: CANARY_ERRORS, touches: [canary.id] });
  s.ok("15b", "SIMULATION canary trips and pays its bounty", await canary.trip(finder, sig));
  s.ok("15", "sync_canaries (permissionless) → LOCKDOWN", await s.acct.syncCanaries());
  await s.fails("16", "Ed25519 spend after lockdown", "LockedDown", await s.signSpend(1n, s.c), { touches: [s.acct.id, d.canary_ed25519, canary.id] });
  s.ok("16b", "ML-DSA still controls the account", await s.spend(500n, s.p));

  // The real canary has to be alive, and its key has to be the published point.
  const real = s.qs.canary(d.canary_ed25519);
  const info = await real.view<{ target_pk: Uint8Array }>("info");
  if (await real.view<boolean>("is_tripped")) throw new Error("the real canary has tripped");
  if (Buffer.compare(Buffer.from(info.target_pk), numsPoint()) !== 0) throw new Error("canary key is not the NUMS point");
}

/** Row 18: the printed hash-based sheet works exactly once. */
async function breakGlass() {
  const s = await Story.start();
  await s.deployArmed();
  const next = WotsKey.fromSeed(seed());
  const fresh = PqKey.random();
  const used = await s.acct.breakglassRotate(fresh, next.root, signWith.breakGlass(WotsKey.fromSeed(s.sheetSeed)));
  s.ok("18a", "break-glass: WOTS signature installs a new PQ key and sheet", used);
  s.pq = fresh;
  const thief = PqKey.random();
  const args = { new_pq: thief.ref, new_root: WotsKey.fromSeed(seed()).root, pop: s.acct.prove(thief) };
  const again = await s.signAdmin("breakglass_rotate", args, signWith.breakGlass(WotsKey.fromSeed(s.sheetSeed)));
  await s.fails("18", "the same sheet is used a second time", "BreakGlassInvalid", again);
}

const results = await Promise.allSettled([ceremony(), guardians(), canaryTrip(), breakGlass()]);
const failed = results.filter((r) => r.status === "rejected");
failed.forEach((r) => console.error(r.reason));

rows.sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
if (failed.length === 0) {
  const proof = { network: "testnet", passphrase: PASSPHRASE, generated_at: new Date().toISOString(), contracts, rows };
  writeFileSync(new URL("../proof.json", import.meta.url), `${JSON.stringify(proof, null, 2)}\n`);
}
console.log(`\n${rows.length} transactions, ${rows.filter((r) => r.expect === "fail").length} of them attacks that failed as required.`);
if (failed.length > 0) {
  console.error(`${failed.length} of ${results.length} stories did NOT complete. proof.json was not written.`);
  process.exit(1);
}
