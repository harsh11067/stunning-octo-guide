/** What the console does on chain. Every write is a real testnet transaction. */
import { type Plan, executePlan, planMigration } from "@quantaswitch/radar/plan";
import {
  type AccountState,
  type ArmParams,
  type AuthorizedCall,
  type ExplainedCall,
  type Guardians,
  NotRefused,
  PqKey,
  QuantaError,
  QuantaSwitch,
  type Signer,
  demoKey,
  deploySimulationCanary,
  explain,
  fromHex,
  landRefusal,
  readAccounts,
  sessionKey,
  signWith,
  specs,
  toHex,
  transferArgs,
} from "@quantaswitch/sdk";
import { Asset, Contract, Keypair, StrKey, type Transaction, xdr } from "@stellar/stellar-sdk";
import { DAY, PASSPHRASE, RPC_URL, XLM, d, xlm } from "./config.ts";
import { forgeCanary } from "./canary.ts";
import { fund, radar, reader, scan, server, visitorClient } from "./net.ts";
import { sheetKey } from "./sheet.ts";
import { type Where, createPasskey, usePasskey } from "./passkey.ts";
import { cancellable, get, log, set, setMeta, step } from "./store.ts";
import { Vault } from "./vault.ts";
import { Wallet, type WalletView } from "./wallet.ts";

// ---- reading ----------------------------------------------------------------

export { fund, scan };

export interface SessionView {
  id: number;
  perDay: bigint;
  left: bigint;
  expiresAt: number;
  /** This browser holds its key. */
  mine: boolean;
}
export interface Live {
  state: AccountState;
  /** The lockdown in force now, even if nobody has written it down yet. */
  lockdown: string;
  balance: bigint;
  /** What a forged Ed25519 signature could take right now. */
  atRisk: bigint;
  sessions: SessionView[];
  guardians?: Guardians;
  ledger: number;
  trippedCanaries: string[];
}

interface RawSession {
  limits: { token: string; per_period: bigint; spent: bigint; period_ledgers: number; window_start: number }[];
  expires_at: number;
}

let reading: Promise<void> | undefined;
/** Reads the account again. Calls that overlap share one read. */
export const refresh = (): Promise<void> => (reading ??= load().finally(() => (reading = undefined)));

async function load(): Promise<void> {
  const id = get().meta.account;
  if (!id) return;
  const acct = reader.account(id);
  const [[state], { sequence }] = await Promise.all([readAccounts(server, [id]), server.getLatestLedger()]);
  if (!state) return set({ live: undefined });
  const [lockdown, risk, ids, guardians, held, tripped] = await Promise.all([
    acct.view<{ tag: string }>("lockdown"),
    acct.view<{ token: string; now: bigint }[]>("quantum_at_risk"),
    acct.view<number[]>("sessions"),
    acct.view<Guardians | undefined>("guardians"),
    server.getAssetBalance(id, Asset.native(), PASSPHRASE),
    Promise.all(state.canaries.map(async (c) => ((await reader.canary(c).view<boolean>("is_tripped")) ? [c] : []))),
  ]);
  const { vault } = get();
  const sessions = await Promise.all(
    ids.map(async (n): Promise<SessionView[]> => {
      const s = await acct.view<RawSession | undefined>("session", { id: n });
      const l = s?.limits.find((x) => x.token === d.native_token);
      if (!s || !l) return [];
      const rolled = sequence >= l.window_start + l.period_ledgers;
      return [{ id: n, perDay: l.per_period, left: rolled ? l.per_period : l.per_period - l.spent, expiresAt: s.expires_at, mine: vault?.secrets.sessions[n] !== undefined }];
    }),
  );
  const balance = BigInt(held.balanceEntry?.amount ?? 0);
  const allowance = risk.find((r) => r.token === d.native_token)?.now ?? 0n;
  const reach = state.phase === 0 ? balance : allowance;
  await vault?.promote(state.pqHash);
  set({
    live: {
      state,
      lockdown: lockdown.tag,
      balance,
      atRisk: reach < balance ? reach : balance,
      sessions: sessions.flat().filter((s) => s.expiresAt > sequence),
      guardians: guardians ?? undefined,
      ledger: sequence,
      trippedCanaries: tripped.flat(),
    },
  });
}

// ---- clients ----------------------------------------------------------------

const need = <T>(v: T | undefined, what: string): T => {
  if (v === undefined) throw new Error(what);
  return v;
};
const vault = () => need(get().vault, "Unlock your account first.");
const live = () => need(get().live, "The account hasn't loaded yet.");

let client: { fee: string; qs: QuantaSwitch } | undefined;
/** Paid by this browser's Friendbot account, so no server is involved. */
export async function own(): Promise<QuantaSwitch> {
  const { fee } = vault();
  if (client?.fee !== fee.publicKey()) {
    await fund(fee.publicKey());
    client = { fee: fee.publicKey(), qs: QuantaSwitch.withFeeAccount(RPC_URL, PASSPHRASE, fee) };
  }
  return client.qs;
}
const acct = async () => (await own()).account(need(get().meta.account, "Arm an account first."));

/** The strongest signature the phase and lockdown call for. */
export function adminSigner(): Signer {
  const { state, lockdown } = live();
  const v = vault();
  if (state.phase === 0) return signWith.classical(v.classical);
  if (state.phase === 3 || lockdown !== "None") return signWith.pq(v.pq);
  return signWith.hybrid(v.classical, v.pq);
}

// ---- ceremony ---------------------------------------------------------------

/** A throwaway G-account with 10,000 test XLM, to stand in for an old wallet. */
export async function createTestSource(): Promise<string> {
  const key = Keypair.random();
  sourceKey = key;
  await fund(key.publicKey());
  setMeta({ source: { kind: "test", address: key.publicKey() } });
  return key.publicKey();
}
/** Held here only until Genesis creates the vault. */
let sourceKey: Keypair | undefined;

const wallet = async (): Promise<Wallet> => new Wallet(await import("@stellar/freighter-api"), PASSPHRASE);
export const lookAtWallet = async (): Promise<WalletView> => (await wallet()).look();
export async function connectWallet(): Promise<string> {
  const address = await (await wallet()).connect();
  setMeta({ source: { kind: "freighter", address } });
  return address;
}

/** For signing something with the wallet without bringing its account here. */
export const walletAddress = async (): Promise<string> => (await wallet()).connect();
export const signWithWallet = async (address: string, tx: Transaction): Promise<Transaction> => (await wallet()).signer(address).sign(tx);

/** Without a password, a passkey is made on this device or on a phone. */
export async function genesis(how: { password: string } | { passkey: Where }): Promise<void> {
  const v = await Vault.create("password" in how ? how.password : await cancellable((signal) => createPasskey(how.passkey, { signal, onStep: step })));
  if (sourceKey) await v.save({ source: sourceKey.secret() });
  sourceKey = undefined;
  set({ vault: v });
}

export async function unlock(password: string): Promise<void> {
  const passkey = Vault.passkey;
  set({ vault: await Vault.open(passkey ? await cancellable((signal) => usePasskey(passkey, { signal, onStep: step })) : password) });
}

export interface ArmChoices {
  allowance: bigint;
  /** January 1st of this year is the last day Ed25519 can count. */
  sunsetYear?: number;
  rehearsal: boolean;
  guardians: { members: string[]; threshold: number };
}
export async function arm(o: ArmChoices): Promise<void> {
  const { meta } = get();
  const v = vault();
  const root = fromHex(need(meta.root, "Print the recovery sheet first."));
  // A previous attempt may have landed after the page gave up on it.
  if (meta.account && (await readAccounts(server, [meta.account])).length > 0) return finishArm();
  const qs = await own();
  const canaries = [d.canary_ed25519, d.canary_p256];
  if (o.rehearsal) {
    let id = meta.rehearsal;
    if (!id) {
      step("Building a rehearsal canary");
      const r = await deploySimulationCanary(qs, d.wasm.canary, d.native_token);
      id = r.canary.id;
      setMeta({ rehearsal: id });
      log({ text: "Rehearsal canary deployed (simulation, its key is public)", hash: r.tx.hash });
    }
    canaries.push(id);
  }
  step("Signing the commitment and deploying");
  const { sequence } = await server.getLatestLedger();
  const params: ArmParams = {
    pq: v.pq.ref,
    breakglass_root: root,
    canaries,
    classical_sunset: o.sunsetYear ? sequence + Math.floor((Date.UTC(o.sunsetYear, 0, 1) - Date.now()) / 5_000) : undefined,
    allowances: [{ token: d.native_token, per_period: o.allowance, period_ledgers: DAY }],
    guardians: { ...o.guardians, delay_ledgers: RECOVERY_DELAY },
    min_hybrid_ledgers: 1,
  };
  const init = { classical: v.classical.rawPublicKey(), genesis: { tag: "Armed" as const, values: [params] as [ArmParams] } };
  const salt = crypto.getRandomValues(new Uint8Array(32));
  const factory = qs.factory(d.factory);
  // Known before it exists, so a lost response can't lose the account.
  setMeta({ account: await factory.predict(salt, init) });
  const r = await factory.deploy(salt, init, v.pq);
  log({ text: "Armed: account deployed, ML-DSA key hash committed, canaries subscribed", hash: r.hash });
  await finishArm();
}
async function finishArm(): Promise<void> {
  setMeta({ stage: 3 });
  await refresh();
}

export async function plan(): Promise<Plan> {
  const { meta } = get();
  return planMigration(need(meta.source, "No old account was chosen.").address, need(meta.account, "Arm an account first."), radar);
}
export async function move(p: Plan): Promise<void> {
  const source = need(get().meta.source, "No old account was chosen.");
  const label = get().busy;
  const key = source.kind === "freighter" ? (await wallet()).signer(source.address, () => step("Approve this in your wallet")) : Keypair.fromSecret(need(vault().secrets.source, "The test account's key is missing."));
  await executePlan(p, QuantaSwitch.withFeeAccount(RPC_URL, PASSPHRASE, key), (s, hash) => {
    log({ text: s.text, hash });
    if (label) step(label);
  });
  setMeta({ stage: 4 });
  await refresh();
}
/** For people who skipped the old account. */
export async function fundFromFriendbot(): Promise<void> {
  const qs = await own();
  const r = await qs.transfer(d.native_token, vault().fee.publicKey(), need(get().meta.account, "Arm an account first."), 1_000n * XLM, vault().fee);
  log({ text: "Funded with 1,000 test XLM", hash: r.hash });
  setMeta({ stage: 4 });
  await refresh();
}

// ---- paying -----------------------------------------------------------------

export type How = "classical" | "pq" | "hybrid" | `session:${number}`;

/** Signatures the contract accepts for a payment now, the best default first. */
export function waysToPay(l: Live, amount: bigint, hasClassical = true): How[] {
  const locked = l.lockdown !== "None";
  const sessions = locked || l.state.phase === 3 ? [] : l.sessions.filter((s) => s.mine && s.left >= amount).map((s): How => `session:${s.id}`);
  if (l.state.phase === 0) return ["classical"];
  if (l.state.phase === 3 || locked) return ["pq"];
  if (l.state.phase === 2) return [...sessions, "hybrid"];
  return [...sessions, "pq", ...(hasClassical && amount <= l.atRisk ? (["classical"] as const) : [])];
}
function payer(how: How): Signer {
  const v = vault();
  if (how === "classical") return signWith.classical(v.classical);
  if (how === "pq") return signWith.pq(v.pq);
  if (how === "hybrid") return signWith.hybrid(v.classical, v.pq);
  const id = Number(how.slice(8));
  return signWith.session(id, Keypair.fromSecret(need(v.secrets.sessions[id], "This browser has no key for that session.")));
}

export interface Payment {
  call: AuthorizedCall;
  how: How;
  amount: bigint;
  /** What the signature allows, read back from the signed entry itself. */
  says: ExplainedCall[];
}
export const validRecipient = (to: string): boolean => StrKey.isValidEd25519PublicKey(to) || StrKey.isValidContract(to);

export async function preparePayment(to: string, amount: bigint, how: How): Promise<Payment> {
  const qs = await own();
  const from = need(get().meta.account, "Arm an account first.");
  const call = await qs.authorize(d.native_token, "transfer", transferArgs(from, to, amount), { signers: { [from]: payer(how) } });
  return { call, how, amount, says: call.auth.flatMap(explain) };
}
/** Kept so that the attack range can replay it. */
let lastPayment: AuthorizedCall | undefined;
/** What the ceremony commits to. The contract allows less, but a veto needs time. */
export const RECOVERY_DELAY = 3 * DAY;
export const canReplay = (): boolean => lastPayment !== undefined;

export async function sendPayment(p: Payment): Promise<string> {
  const qs = await own();
  const r = await qs.submitter.submit(p.call);
  lastPayment = p.call;
  const session = p.how.startsWith("session:");
  log({ text: `Sent ${xlm(p.amount)} XLM, signed with ${HOW[p.how.split(":")[0]!]}`, hash: r.hash });
  if (session) setMeta({ usedSession: true });
  await refresh();
  return r.hash;
}
export const HOW: Record<string, string> = {
  classical: "Ed25519 alone",
  pq: "ML-DSA",
  hybrid: "Ed25519 and ML-DSA",
  session: "a session key",
};

export async function addSession(perDay: bigint, days: number): Promise<void> {
  const key = Keypair.random();
  const { sequence } = await server.getLatestLedger();
  const r = await (await acct()).addSession(
    {
      key: { tag: "Ed25519", values: [key.rawPublicKey()] },
      limits: [{ token: d.native_token, per_period: perDay, period_ledgers: DAY }],
      expires_at: sequence + days * DAY,
    },
    adminSigner(),
  );
  const v = vault();
  await v.save({ sessions: { ...v.secrets.sessions, [r.id]: key.secret() } });
  log({ text: `Session ${r.id}: up to ${xlm(perDay)} XLM a day for ${days} ${days === 1 ? "day" : "days"}`, hash: r.hash });
  await refresh();
}

// ---- changing the account ---------------------------------------------------

export async function admin(fn: string, args: object, text: string): Promise<void> {
  const r = await (await acct()).call(fn, args, adminSigner());
  log({ text, hash: r.hash });
  await refresh();
}

/** Trips the rehearsal canary, whose key is public, and has the account notice. */
export async function rehearseQDay(): Promise<void> {
  const id = need(get().meta.rehearsal, "This account has no rehearsal canary.");
  const qs = await own();
  const canary = qs.canary(id);
  if (!(await canary.view<boolean>("is_tripped"))) {
    step("Forging the canary's signature");
    const finder = vault().fee.publicKey();
    const r = await canary.trip(finder, demoKey().sign(await canary.messageFor(finder)));
    log({ text: "Rehearsal canary tripped (simulation)", hash: r.hash });
  }
  step("Telling the account");
  const r = await (await acct()).syncCanaries();
  log({ text: "Lockdown: the account refuses Ed25519 from now on", hash: r.hash });
  await refresh();
}

/**
 * Installs a new ML-DSA key with the printed sheet. The sheet signs exactly one
 * message: a second signature would let others forge a third. So the signed call
 * is stored first, and every retry sends that same call.
 */
export async function useSheet(words: string, newRoot: Uint8Array): Promise<void> {
  const v = vault();
  const a = await acct();
  if (!v.secrets.rescue) {
    const old = sheetKey(words);
    const { breakglass_root } = await a.view<{ breakglass_root?: Uint8Array }>("config");
    // Checked before signing, because even a refused signature is used up.
    if (!breakglass_root || toHex(breakglass_root) !== toHex(old.root)) throw new QuantaError("BreakGlassInvalid", "the sheet doesn't match the account");
    const next = await v.nextPq();
    const args = specs.account.funcArgsToScVals("breakglass_rotate", { new_pq: next.ref, new_root: newRoot, pop: a.prove(next) });
    const { sequence } = await server.getLatestLedger();
    const call = await a.qs.authorize(a.id, "breakglass_rotate", args, { signers: { [a.id]: signWith.breakGlass(old) }, validFor: DAY });
    const signed = { func: call.func.toXdr("base64"), auth: call.auth.map((e) => e.toXdr("base64")) };
    await v.save({ rescue: { ...signed, root: toHex(newRoot), until: sequence + DAY } });
  }
  const saved = v.secrets.rescue!;
  if (live().ledger > saved.until) throw new Error("The signed rescue expired before it landed. Its sheet must not sign again: use your ML-DSA key to commit a new one.");
  const next = await v.nextPq();
  const r = await a.qs.submitter.submit({
    func: xdr.HostFunction.fromXdr(saved.func, "base64"),
    auth: saved.auth.map((e) => xdr.SorobanAuthorizationEntry.fromXdr(e, "base64")),
  });
  setMeta({ root: saved.root });
  await v.promote(toHex(next.ref.pk_hash));
  log({ text: "Break-glass: new ML-DSA key and new sheet installed, all sessions ended", hash: r.hash });
  await refresh();
}

// ---- attacks ----------------------------------------------------------------

export type AttackId = "takeover" | "drain" | "skim" | "replay" | "canary";
export interface Outcome {
  hash: string;
  /** The contract's error, or undefined when the attack worked. */
  refusal?: string;
}

/**
 * Attacks this account as someone who can forge Ed25519: by signing with its
 * real Ed25519 key, since a perfect forgery looks exactly the same.
 */
export async function attack(id: AttackId): Promise<Outcome> {
  if (id === "canary") {
    const r = await forgeCanary("Ed25519");
    log({ text: `Attack: ${ATTACK_NAME[id]}. Refused (${r.refusal})`, hash: r.hash, refused: true });
    return r;
  }
  const { key: thief, qs } = await visitorClient();
  const me = need(get().meta.account, "Arm an account first.");
  const { state, balance, sessions } = live();
  const forged = { signers: { [me]: signWith.classical(vault().classical) } };
  const pay = (n: bigint) => qs.authorize(d.native_token, "transfer", transferArgs(me, thief.publicKey(), n), forged);

  let call: AuthorizedCall;
  if (id === "takeover") {
    const theirs = PqKey.random();
    call = await qs.authorize(me, "rotate_pq", specs.account.funcArgsToScVals("rotate_pq", { new: theirs.ref, pop: qs.account(me).prove(theirs) }), forged);
  } else if (id === "drain") call = await pay(balance);
  else if (id === "skim") call = await pay(XLM);
  else call = need(lastPayment, "Send a payment first, so there is something to replay.");

  // A replay gets as far as charging the limits before its nonce is refused.
  const writes = [new Contract(me).getFootprint(), ...sessions.map((s) => sessionKey(me, s.id))];
  let out: Outcome;
  try {
    const r = await landRefusal(server, PASSPHRASE, thief, call, { touches: [me, ...state.canaries], writes });
    out = { hash: r.hash, refusal: r.error };
  } catch (e) {
    if (!(e instanceof NotRefused)) throw e;
    out = { hash: (await qs.submitter.submit(call)).hash };
  }
  log({ text: `Attack: ${ATTACK_NAME[id]}. ${out.refusal ? `Refused (${out.refusal})` : "It worked, within the limit"}`, hash: out.hash, refused: out.refusal !== undefined });
  await refresh();
  return out;
}
export const ATTACK_NAME: Record<AttackId, string> = {
  takeover: "replace the ML-DSA key",
  drain: "take the whole balance",
  skim: "take 1 XLM",
  replay: "replay your last payment",
  canary: "steal the canary's bounty",
};
