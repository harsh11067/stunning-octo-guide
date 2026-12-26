/**
 * v2 on testnet: what happens after a key is stolen. As in v1 every attack is
 * really submitted, and must fail on chain with the exact error named here.
 * Writes the `v2` section of proof.json. Needs no secrets.
 *
 * The accounts here live on a fast clock, where a "day" lasts 20 or 10
 * seconds, or this would take a month. That is a setting of the account, not
 * another code path, and such an account can't reach security stage 2.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { Address, Keypair, type Transaction, scValToNative, type xdr } from "@stellar/stellar-sdk";
import {
  ANY_RELEASE,
  type Approver,
  type AuthorizedCall,
  By,
  CAN,
  type Change,
  type ErrorNames,
  type IncidentReport,
  IncidentRegistry,
  LIFEBOAT_ERRORS,
  Lifeboat,
  PqKey,
  type QuantaSwitch,
  type ReleaseMeta,
  type ReleasePolicy,
  ReleaseRegistry,
  RELEASE_ERRORS,
  RING,
  type RescueAccount,
  RescueFactory,
  type RescueInit,
  type RescueKey,
  type TxResult,
  type When,
  WotsKey,
  boatKeys,
  createContract,
  demoKey,
  deploySimulationCanary,
  dormancyPlan,
  fromHex,
  guardianCommitment,
  invocation,
  landRefusal,
  readDormancyAccount,
  registryEntryKeys,
  rescueKey,
  rescueKeys,
  sealWith,
  specs,
  toHex,
  transferArgs,
} from "../packages/sdk/src/index.ts";
import { PASSPHRASE, XLM, explorer, freshClient, loadDeployments, loadV2, server } from "./lib.ts";

const d = loadDeployments();
const v2 = loadV2();
const token = d.native_token;
const canaries = [d.canary_ed25519, d.canary_p256];
const HORIZON = process.env.HORIZON_URL ?? "https://horizon-testnet.stellar.org";

interface Row {
  id: string;
  name: string;
  /** `rejected`: no validator would even put it into a ledger. */
  expect: "ok" | "fail" | "rejected";
  error?: string;
  tx?: string;
  explorer?: string;
  cpu?: number;
  fee_stroops?: string;
  tx_bytes?: number;
}
const rows: Row[] = [];
const contracts: Record<string, string> = { factory: v2.factory, incidents: v2.incidents, lifeboat: v2.lifeboat };
const seed = () => crypto.getRandomValues(new Uint8Array(32));

function add(r: Row) {
  rows.push(r);
  const mark = r.expect === "ok" ? "\x1b[32m✔\x1b[0m" : `\x1b[31m✘ ${r.error}\x1b[0m`;
  console.log(`${r.id.padStart(4)}  ${r.name}  ${mark}${r.explorer ? `\n      ${r.explorer}` : ""}`);
}
const ok = <T extends TxResult>(id: string, name: string, r: T): T => {
  add({ id, name, expect: "ok", tx: r.hash, explorer: explorer(r.hash), cpu: r.cpu, fee_stroops: `${r.fee}`, tx_bytes: r.bytes });
  return r;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits for both clocks of a deadline, plus the ledger that shows it. */
async function until(w: When): Promise<void> {
  for (;;) {
    const l = await server.getLatestLedger();
    if (BigInt(l.closeTime) >= w.secs && l.sequence >= w.ledger) return;
    await sleep(2_000);
  }
}

interface Guard extends Approver {
  signer: Keypair;
}

/** One hot account with its haven, guardians, helper and thief. */
class Vault {
  readonly qs: QuantaSwitch;
  readonly payer: Keypair;
  readonly ed = Keypair.random();
  pq = PqKey.random();
  readonly coldKey = PqKey.random();
  sheet = WotsKey.fromSeed(seed());
  readonly guards: Guard[];
  readonly helper = Keypair.random();
  readonly thief = Keypair.random();
  hot!: RescueAccount;
  haven!: RescueAccount;

  private constructor(qs: QuantaSwitch, payer: Keypair) {
    this.qs = qs;
    this.payer = payer;
    this.guards = [Keypair.random(), Keypair.random()].map((signer) => ({ guardian: signer.publicKey(), salt: seed(), signer }));
  }

  static async open(daySecs: bigint, tweak: Partial<RescueInit> = {}) {
    const { qs, payer } = await freshClient();
    const v = new Vault(qs, payer);
    for (const k of [...v.guards.map((g) => g.signer), v.helper, v.thief]) await server.fundAddress(k.publicKey());
    const guardians = { commitments: v.guards.map(guardianCommitment), threshold: 2, delay_days: 2 };
    const base: RescueInit = {
      pq: v.coldKey.ref,
      canaries,
      budgets: [{ token, per_day: 100n * XLM }],
      guardians,
      helpers: [],
      code: { tag: "Pinned" },
      release_policy: ANY_RELEASE,
      hybrid_days: 1,
      day_secs: daySecs,
    };
    const { haven: _, ...hot }: RescueInit = {
      ...base,
      classical: v.ed.rawPublicKey(),
      pq: v.pq.ref,
      breakglass_root: v.sheet.root,
      helpers: [{ who: v.helper.publicKey(), can: CAN.freeze | CAN.sweep }],
      ...tweak,
    };
    const r = await new RescueFactory(qs, v2.factory).deployPair(seed(), { init: hot, pq: v.pq }, { init: base, pq: v.coldKey });
    v.hot = r.hot;
    v.haven = r.haven;
    await qs.transfer(token, payer.publicKey(), v.hot.id, 1_000n * XLM, payer);
    return { v, r };
  }

  get c(): RescueKey {
    return rescueKey.classical(this.ed);
  }
  get p(): RescueKey {
    return rescueKey.owner(this.pq);
  }
  get cp(): RescueKey {
    return rescueKey.both(this.ed, this.pq);
  }
  signPay(n: bigint, key: RescueKey, validFor?: number, to = this.thief.publicKey()) {
    return this.hot.sign(token, "transfer", transferArgs(this.hot.id, to, n * XLM), key, { validFor });
  }
  signCall(fn: string, args: object, key: RescueKey) {
    return this.hot.sign(this.hot.id, fn, specs.rescue.funcArgsToScVals(fn, args), key);
  }
  bare(fn: string, args: object): AuthorizedCall {
    return { func: invocation(this.hot.id, fn, specs.rescue.funcArgsToScVals(fn, args)), auth: [] };
  }
  async refused(id: string, name: string, error: string, call: AuthorizedCall, o: { names?: ErrorNames; touches?: string[] } = {}) {
    const r = await landRefusal(server, PASSPHRASE, this.payer, call, {
      names: this.hot.names,
      ...o,
      touches: o.touches ?? [this.hot.id, ...canaries],
      keys: rescueKeys(this.hot.id, { paid: [this.thief.publicKey(), this.payer.publicKey()] }),
      expect: error,
    });
    add({ id, name, expect: "fail", error: r.error, tx: r.hash, explorer: explorer(r.hash) });
  }
}

/** Rows 35–48: one account, one thief, and everyone who can stop them. */
async function heist() {
  const { v, r } = await Vault.open(20n);
  const { hot, haven, thief } = v;
  contracts.example_vault = hot.id;
  contracts.example_haven = haven.id;
  ok("35", "a hot account and its cold haven are born in one transaction", r);
  ok("35a", "the Ed25519 key pays 10 XLM at once, from the instant budget of 100 a day", await hot.pay(token, v.payer.publicKey(), 10n * XLM, v.c));

  // The thief has the Ed25519 key.
  await v.refused("36", "the thief pays out 101 XLM", "UseQueue", await v.signPay(101n, v.c));
  const theft = ok("37", "the thief queues 600 XLM instead, for everyone to see", await hot.queueTransfer(token, thief.publicKey(), 600n * XLM, v.c));
  await v.refused("38", "the thief executes it before the delay is over", "QueueNotReady", v.bare("execute_queued", { id: theft.id }));
  ok("39", "the owner calls it off with ML-DSA", await hot.cancel(theft.id, v.p));
  await v.refused("39a", "the thief executes it all the same", "NotFound", v.bare("execute_queued", { id: theft.id }));

  const mine = ok("40a", "the owner queues 200 XLM", await hot.queueTransfer(token, v.payer.publicKey(), 200n * XLM, v.p));
  await v.refused("40", "the thief calls off the owner's payment", "TierTooLow", await hot.signRefused("cancel", { by: By.classical, id: mine.id }, v.c));
  await until((await hot.queue())[0]!.ready);
  ok("40b", "after the delay anyone can execute the owner's payment", await hot.executeQueued(mine.id));

  const reroute: Change = { tag: "Haven", values: [thief.publicKey()] };
  await v.refused("41", "the thief makes themself the haven", "InsufficientSignature", await v.signCall("propose", { by: By.owner, change: reroute }, v.c));
  const change = ok("42a", "a thief with BOTH keys proposes it: it has to wait 14 days", await hot.propose(reroute, v.cp));
  ok("42", "two guardians call it off", await hot.byGuardians("cancel", { id: change.id }, v.guards));

  // Signatures that leaked.
  const phished = await v.signPay(50n, v.p, 110);
  const stale = await v.signPay(1n, v.p, 6);
  await v.refused("45", "a wallet is tricked into signing for a whole day", "ValidityTooLong", await v.signPay(50n, v.p, 86_400));
  await sleep(12_000);
  await v.refused("45a", "a genuine ML-DSA signature, seconds after it expired", "SignatureExpired", stale);
  ok("44a", "the owner voids every signature made so far", await hot.bumpEpoch(v.p));
  await v.refused("44", "a phished ML-DSA signature that was still valid", "StaleEpoch", phished);

  // The helper.
  const { helper } = v;
  const forged = await v.signPay(50n, rescueKey.classical(helper), undefined, helper.publicKey());
  await v.refused("46", "the helper tries to pay itself", "InvalidSignature", forged);
  ok("47a", "one guardian freezes the account", await hot.byGuardians("freeze", {}, v.guards.slice(0, 1)));
  await v.refused("47", "the thief pays from a frozen account", "Frozen", await v.signPay(1n, v.c));
  await until((await hot.config()).freeze.until);
  ok("48", "the freeze ends by itself, and the owner pays", await hot.pay(token, v.payer.publicKey(), XLM, v.p));
  const sweep = await hot.outside("sweep_to_haven", { by: By.helper(helper.publicKey()), tokens: [token] }, { [helper.publicKey()]: helper });
  ok("43", "the helper moves everything to the haven, the only place it can", sweep);
}

/** Rows 55–57: the owner's own key is stolen, and nobody can tell who is who. */
async function dispute() {
  const { v } = await Vault.open(20n);
  const { hot, haven, thief } = v;
  const id = (await hot.queueTransfer(token, thief.publicKey(), 900n * XLM, v.p)).id;
  ok("55a", "a thief has the ML-DSA key and queues 900 XLM: two guardians call it off", await hot.byGuardians("cancel", { id }, v.guards));
  ok("55b", "the guardians start replacing the stolen key", await hot.recoveryInitiate(PqKey.random(), v.guards));
  ok("55c", "the thief, who has both keys, vetoes that. The account is now contested", await hot.call("recovery_veto", {}, v.cp));
  const again = await hot.signRefused("queue_transfer", { by: By.owner, token, to: thief.publicKey(), amount: XLM }, v.p);
  await v.refused("55", "while contested, the thief queues another payment", "Contested", again);
  ok("55d", "but a stranger may send the money to the haven", await hot.outside("sweep_to_haven", { by: By.anyone, tokens: [token] }));
  const held = scValToNative(await v.qs.read(token, "balance", [Address.fromString(haven.id).toScVal()])) as bigint;
  if (held !== 1_000n * XLM) throw new Error(`the haven holds ${held}`);

  const next = WotsKey.fromSeed(seed());
  const fresh = PqKey.random();
  ok("56", "the printed break-glass sheet ends the dispute with a new key", await hot.breakglassRotate(fresh, next.root, v.sheet));
  await v.qs.transfer(token, v.payer.publicKey(), hot.id, 10n * XLM, v.payer);
  await v.refused("56a", "new money arrives, and the thief signs with the stolen ML-DSA key", "PqKeyMismatch", await v.signPay(1n, v.p));
  v.pq = fresh;

  const latest = await server.getLatestLedger();
  const report: IncidentReport = {
    authority: "owner_pq",
    compromised_since_ledger: latest.sequence - 60,
    disputed_txs: [],
    disputed_destinations: [thief.publicKey()],
    evidence_uri: "https://github.com/harsh11067/stunning-octo-guide/blob/main/proof.json",
    evidence_hash: new Uint8Array(32),
  };
  const incidents = new IncidentRegistry(v.qs, v2.incidents);
  const args = specs.incidents.funcArgsToScVals("file", { account: hot.id, report }) as xdr.ScVal[];
  await v.refused("57a", "the Ed25519 key files a false incident report", "InsufficientSignature", await hot.sign(v2.incidents, "file", args, v.c));
  ok("57", "the owner puts the incident on record", await incidents.file(hot, report, v.p));
}

/** Rows 49–53: new code for everyone, and two accounts that judge it. */
async function releases() {
  const DAY = 10n;
  const { qs, payer } = await freshClient();
  // The accounts of this story are born on version 2.0.0, as older ones were.
  const old = await createContract(qs, fromHex(v2.wasm.factory), specs.rescueFactory.funcArgsToScVals("__constructor", { account_wasm: fromHex(v2.wasm.account_2_0) }));
  const factory = new RescueFactory(qs, scValToNative(old.value!));
  contracts.factory_2_0_DRILL = factory.id;
  const [auditor, funder] = [Keypair.random(), payer];
  await server.fundAddress(auditor.publicKey());
  const base = (pq: PqKey): RescueInit => ({
    pq: pq.ref,
    canaries: [],
    budgets: [{ token, per_day: 100n * XLM }],
    guardians: { commitments: [], threshold: 0, delay_days: 0 },
    helpers: [],
    code: { tag: "Pinned" },
    release_policy: ANY_RELEASE,
    hybrid_days: 1,
    day_secs: DAY,
  });
  const keys = [PqKey.random(), PqKey.random(), PqKey.random()];
  const council: RescueAccount[] = [];
  for (const k of keys) council.push((await factory.deploy(seed(), base(k), k)).account);
  const members = council.map((m) => m.id);
  const code = (k: keyof typeof v2.wasm) => fromHex(v2.wasm[k]);
  const made = await createContract(
    qs,
    code("registry"),
    specs.releases.funcArgsToScVals("__constructor", { council: { members, threshold: 3, emergency: 2 }, first: code("account_2_0"), day_secs: DAY }),
  );
  const registry = new ReleaseRegistry(qs, scValToNative(made.value!));
  contracts.release_registry_DRILL = registry.id;
  // Each council member sends their own transactions, so they can do it at once.
  const desks = await Promise.all(members.map(async () => new ReleaseRegistry((await freshClient()).qs, registry.id)));
  ok("49a", "a release registry whose council is three post-quantum accounts", made);

  const strict: ReleasePolicy = { min_notice_secs: 14n * DAY, auditors: [auditor.publicKey()], min_auditors: 1, require_rollback_safe: true, max_deny_to_allow: 0 };
  const follow = { registry: registry.id, code: { tag: "Following" as const, values: [RING.stable] as [0 | 1] } };
  const [ka, kb, kc] = [PqKey.random(), PqKey.random(), PqKey.random()];
  const a = (await factory.deploy(seed(), { ...base(ka), ...follow }, ka)).account;
  const b = (await factory.deploy(seed(), { ...base(kb), ...follow, release_policy: strict }, kb)).account;
  const c = (await factory.deploy(seed(), base(kc), kc)).account;
  Object.assign(contracts, { follower_A: a.id, follower_B_strict: b.id, pinned_C: c.id });
  const version = async (x: RescueAccount) => (await x.code()).version;
  const expect = async (what: string, want: [string, string, string]) => {
    const got = await Promise.all([a, b, c].map(version));
    if (got.join() !== want.join()) throw new Error(`${what}: A, B, C run ${got}, not ${want}`);
  };

  /** Signatures of council members, each in its account's own format. */
  const sign = async (who: number[]) => {
    const now = BigInt((await server.getLatestLedger()).closeTime);
    return Object.fromEntries(who.map((i) => [members[i]!, sealWith(rescueKey.owner(keys[i]!), { epoch: 0, expiresAt: now + 100n })]));
  };
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const file = (p: string) => new Uint8Array(createHash("sha256").update(readFileSync(new URL(`../releases/${p}`, import.meta.url))).digest());
  const meta = (v: string, k: keyof typeof v2.wasm, claims: { denyToAllow: number }): ReleaseMeta => ({
    version: v,
    wasm_hash: code(k),
    git_commit: fromHex(head),
    attestation: new Uint8Array(32), // no CI attestation: these builds are a drill
    rebuild_hash: code(k),
    spec_diff_hash: file(`${v}/interface.diff`),
    dar_report_hash: file(`${v}/dar.json`),
    deny_to_allow: claims.denyToAllow,
    rollback_safe: true,
    notes_uri: `https://github.com/harsh11067/stunning-octo-guide/tree/main/releases/${v}`,
  });
  const propose = async (ring: 0 | 1, m: ReleaseMeta, audited: boolean) => {
    await registry.call("propose", { ring, meta: m, proposer: members[0] }, await sign([0]));
    const id = await registry.count();
    const all = await sign([0, 1, 2]);
    await Promise.all([0, 1, 2].map((i) => desks[i]!.call("approve", { id, approver: members[i] }, all)));
    if (audited) await registry.call("approve", { id, approver: auditor.publicKey() }, { [auditor.publicKey()]: auditor });
    return id;
  };
  const schedule = async (id: number) => {
    const r = await registry.call("schedule", { id });
    return { r, activates: (await registry.release(id))!.activates };
  };
  const activate = async (id: number, when: When) => {
    await until(when);
    return registry.call("activate", { id });
  };
  const canary = async (m: ReleaseMeta) => {
    const id = await propose(RING.canary, m, false);
    await activate(id, (await schedule(id)).activates);
    await until((await registry.ring(RING.canary)).since);
  };
  const refuse = async (id: string, name: string, error: string, on: RescueAccount | ReleaseRegistry, call: AuthorizedCall) => {
    const names: ErrorNames = on instanceof ReleaseRegistry ? RELEASE_ERRORS : on.names;
    const keys = on instanceof ReleaseRegistry ? [] : rescueKeys(on.id);
    const r = await landRefusal(server, PASSPHRASE, funder, call, { names, touches: [on.id, registry.id, a.id], keys: [...keys, ...registryKeys(registry.id)], expect: error });
    add({ id, name, expect: "fail", error: r.error, tx: r.hash, explorer: explorer(r.hash) });
  };

  // 3.0.0, the real update that brings the shield to old accounts.
  const good = meta("3.0.0", "account", { denyToAllow: 0 });
  await canary(good);
  const g = await propose(RING.stable, good, true);
  const gs = await schedule(g);
  ok("49b", "release 3.0.0 is audited, soaked on the canary ring, and scheduled with 14 days' notice", gs.r);
  // The evil one uses the time to soak.
  const evil = meta("3.1.0-drill", "drill_evil", { denyToAllow: 0 });
  await canary(evil);
  ok("49", "3.0.0 goes live: the followers A and B switch in one ledger, pinned C doesn't", await activate(g, gs.activates));
  await expect("after 3.0.0", ["3.0.0", "3.0.0", "2.0.0"]);

  // The council turned, or was hacked. No auditor signs this one.
  const e = await propose(RING.stable, evil, false);
  const es = await schedule(e);
  ok("50a", "a hacked council schedules 3.1.0, which drops the instant budget. No auditor approved it", es.r);
  ok("50", "anyone has the strict account B pin itself in time", await b.pinIfPolicyViolated());
  await refuse("51", "the same on A, whose owner accepts any release", "PolicyNotViolated", a, {
    func: invocation(a.id, "pin_if_policy_violated", []),
    auth: [],
  });
  ok("50b", "3.1.0 goes live: only A runs it", await activate(e, es.activates));
  await expect("after 3.1.0", ["3.1.0-drill", "3.0.0", "2.0.0"]);

  const back = await registry.call("rollback", { ring: RING.stable, approvers: [members[0], members[1]] }, await sign([0, 1]));
  ok("52", "two council members roll back: A is on 3.0.0 again, at once", back);
  await expect("after the rollback", ["3.0.0", "3.0.0", "2.0.0"]);
  const revoked = await registry.call("revoke", { hash: evil.wasm_hash, approvers: members }, await sign([0, 1, 2]));
  ok("53a", "the full council revokes the evil code for good", revoked);
  const to: Change = { tag: "UnpinTo", values: [evil.wasm_hash] };
  const move = await b.signRefused("propose", { by: By.owner, change: to }, rescueKey.owner(kb));
  await refuse("53", "B's owner is tricked into moving to it", "ReleaseNotApproved", b, move);
}

/** The registry entries an account reads while it judges a release. */
const registryKeys = (id: string): xdr.LedgerKey[] => registryEntryKeys(id, 8, fromHex(v2.wasm.drill_evil));

/** Row 54: an ordinary account that leaves a will. */
async function dormancy() {
  const heir = Keypair.random();
  await server.fundAddress(heir.publicKey());
  /** An account that was active just now, and its signed plan. */
  const owner = async (seconds: number) => {
    const { qs, payer } = await freshClient();
    await qs.transfer(token, payer.publicKey(), heir.publicKey(), XLM, payer);
    const account = await readDormancyAccount(HORIZON, payer.publicKey());
    const plan = dormancyPlan(account!, seconds / 86_400, heir.publicKey(), PASSPHRASE);
    plan.tx.sign(payer);
    return { qs, payer, ...plan };
  };
  const refused = async (id: string, name: string, tx: Transaction) => {
    const r = await server.sendTransaction(tx);
    if (r.status !== "ERROR") throw new Error(`the network took a plan it should refuse: ${r.status}`);
    add({ id, name, expect: "rejected", error: r.errorResult!.result.type });
  };
  const SILENT = 60;
  const [gone, alive] = await Promise.all([owner(SILENT), owner(5)]);
  await refused("54", `an heir uses a dormancy plan before the owner was silent for ${SILENT} seconds`, gone.tx);
  await alive.qs.transfer(token, alive.payer.publicKey(), heir.publicKey(), XLM, alive.payer);
  await sleep((SILENT + 10) * 1_000);
  await refused("54b", "a plan is void once its owner has done anything at all", alive.tx);
  const sent = await server.sendTransaction(gone.tx);
  if (sent.status === "ERROR") throw new Error(`the plan was refused: ${sent.errorResult?.result.type}`);
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  if (res.status !== "SUCCESS") throw new Error(`the plan ended as ${res.status}`);
  const name = `after ${SILENT} seconds of silence the plan pays ${gone.moves[0]!.amount} XLM to the heir`;
  add({ id: "54a", name, expect: "ok", tx: sent.hash, explorer: explorer(sent.hash), fee_stroops: `${res.resultXdr.feeCharged}`, tx_bytes: gone.tx.toEnvelope().toXdr().length });
}

/** Rows 58–60: a quiet thief, an owner who never looks, and no watchtower. */
async function asleep() {
  const { v } = await Vault.open(20n);
  const { hot, thief } = v;
  contracts.example_two_keys = hot.id;
  ok("58", "the owner turns on two-key mode. It makes the account safer, so it counts at once", await hot.propose({ tag: "TwoKeys", values: [true] }, v.cp));
  await v.refused("58a", "the thief, who has the Ed25519 key, quietly takes 1 XLM of the daily budget", "UseQueue", await v.signPay(1n, v.c));
  const theft = ok("58b", "the thief queues 600 XLM. Nobody is watching, and nobody answers", await hot.queueTransfer(token, thief.publicKey(), 600n * XLM, v.c));
  await v.refused("58c", "the thief confirms their own payment", "NotAllowedForTier", await hot.signRefused("confirm", { by: By.classical, id: theft.id }, v.c));
  const mine = ok("59", "the owner queues 200 XLM", await hot.queueTransfer(token, v.payer.publicKey(), 200n * XLM, v.p));
  await v.refused("59a", "a thief who has only the ML-DSA key claims to be the Ed25519 key, and confirms it", "InsufficientSignature", await v.signCall("confirm", { by: By.classical, id: mine.id }, v.p));
  ok("59b", "two guardians confirm the owner's payment", await hot.byGuardians("confirm", { id: mine.id }, v.guards));
  const queue = await hot.queue();
  await until(queue.reduce((a, b) => (b.ready.secs > a.secs ? b.ready : a), queue[0]!.ready));
  await v.refused("58d", "the delay is over and still nobody has stopped the theft, but it can't leave", "NotConfirmed", v.bare("execute_queued", { id: theft.id }));
  ok("59c", "the confirmed payment leaves", await hot.executeQueued(mine.id));
  const off = ok("60", "a thief with BOTH keys turns two-key mode off: it has to wait 14 days", await hot.propose({ tag: "TwoKeys", values: [false] }, v.cp));
  const wait = (await hot.pending()).find((p) => p.id === off.id)!.ready.secs - BigInt((await server.getLatestLedger()).closeTime);
  if (wait < 12n * 20n) throw new Error(`it waits only ${wait} seconds`);
  ok("60a", "which leaves the guardians two weeks to call it off", await hot.byGuardians("cancel", { id: off.id! }, v.guards));
}

/** Rows 61–65: ordinary accounts, with one Ed25519 key and nothing else. */
async function lifeboat() {
  const [owner, stranger, mate, second] = await Promise.all([freshClient(), freshClient(), freshClient(), freshClient()]);
  const me = owner.payer.publicKey();
  // Somewhere safe to go: an account with a post-quantum key.
  const pq = PqKey.random();
  const init: RescueInit = {
    pq: pq.ref,
    canaries: [],
    budgets: [{ token, per_day: 100n * XLM }],
    guardians: { commitments: [], threshold: 0, delay_days: 0 },
    helpers: [],
    code: { tag: "Pinned" },
    release_policy: ANY_RELEASE,
    hybrid_days: 1,
    day_secs: 86_400n,
  };
  const haven = (await new RescueFactory(stranger.qs, v2.factory).deploy(seed(), init, pq)).account.id;
  const { canary } = await deploySimulationCanary(stranger.qs, d.wasm.canary, token);
  const holds = async (id: string) => scValToNative(await stranger.qs.read(token, "balance", [Address.fromString(id).toScVal()])) as bigint;
  const plan = { haven, canaries: [...canaries, canary.id], crew: [mate, second].map((c) => c.payer.publicKey()), crew_needed: 2, reward_bps: 50 };

  const mine = new Lifeboat(owner.qs, v2.lifeboat, token);
  ok("61", "an ordinary G… account boards the Lifeboat: one signature, and its money stays where it is", await mine.board(me, plan));
  const theirs = new Lifeboat(stranger.qs, v2.lifeboat, token);
  const args = specs.lifeboat.funcArgsToScVals("evacuate", { owner: me, loads: [{ token, amount: XLM }], rescuer: stranger.payer.publicKey() });
  const early = await landRefusal(server, PASSPHRASE, stranger.payer, { func: invocation(v2.lifeboat, "evacuate", args), auth: [] }, {
    names: LIFEBOAT_ERRORS,
    touches: [v2.lifeboat, ...plan.canaries],
    keys: boatKeys(v2.lifeboat, me),
    expect: "Calm",
  });
  add({ id: "62", name: "a stranger tries to move it while nothing is wrong", expect: "fail", error: early.error, tx: early.hash, explorer: explorer(early.hash) });

  const finder = stranger.payer.publicKey();
  ok("63", "SIMULATION: somebody forges an Ed25519 signature, and a canary trips", await canary.trip(finder, demoKey().sign(await canary.messageFor(finder))));
  const cargo = await theirs.cargo(me, [token]);
  ok("64", "the owner is asleep. A stranger carries everything to the owner's haven, and earns 0.5%", await theirs.evacuate(me, cargo, finder));
  const [saved, sum] = [await holds(haven), cargo[0]!.amount];
  if (saved !== sum - sum / 200n || saved < 9_900n * XLM) throw new Error(`the haven holds ${saved} of ${sum}`);

  // The other way: no canary, but two people the owner trusts.
  const captain = mate.payer.publicKey();
  const crewed = { haven, canaries, crew: [finder, second.payer.publicKey()], crew_needed: 2, reward_bps: 50 };
  ok("65", "another ordinary account boards, with a crew of two friends", await new Lifeboat(mate.qs, v2.lifeboat, token).board(captain, crewed));
  ok("65a", "it loses its key, and both friends call distress", await theirs.distress(captain, [stranger.payer, second.payer]));
  const before = await holds(haven);
  const load = await theirs.cargo(captain, [token]);
  ok("65b", "its money moves to its haven. For a distress call nobody earns anything", await theirs.evacuate(captain, load, finder));
  if ((await holds(haven)) - before !== load[0]!.amount) throw new Error("a part of the money is missing");
}

const stories = { heist, dispute, releases, dormancy, asleep, lifeboat };
const only = process.argv.slice(2);
const chosen = Object.entries(stories).filter(([k]) => only.length === 0 || only.includes(k));
const results = await Promise.allSettled(chosen.map(([, f]) => f()));
const failed = results.filter((r) => r.status === "rejected");
failed.forEach((r) => console.error(r.reason));
rows.sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
if (failed.length === 0 && only.length === 0) {
  const file = new URL("../proof.json", import.meta.url);
  const proof = JSON.parse(readFileSync(file, "utf8"));
  proof.v2 = { generated_at: new Date().toISOString(), contracts, rows };
  writeFileSync(file, `${JSON.stringify(proof, null, 2)}\n`);
}
console.log(`\n${rows.length} steps, ${rows.filter((r) => r.expect !== "ok").length} of them attacks or misuse that failed as required.`);
if (failed.length > 0) {
  console.error(`${failed.length} of ${results.length} stories did NOT complete. proof.json was not written.`);
  process.exit(1);
}
