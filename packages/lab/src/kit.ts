/** What every replay needs: a victim, a thief, a ledger, and a record of what happened. */
import {
  ANY_RELEASE,
  type AuthorizedCall,
  type Approver,
  type Change,
  DANGER,
  NO_SHIELD,
  PqKey,
  type PqKeyRef,
  QuantaSwitch,
  type RescueAccount,
  type RescueEntries,
  RescueFactory,
  type RescueInit,
  type RescueKey,
  type Shield,
  type TxResult,
  type When,
  guardianCommitment,
  invocation,
  landRefusal,
  rescueKey,
  rescueKeys,
  sendAndWait,
  specs,
  toHex,
  transferArgs,
} from "@quantaswitch/sdk";
import { Address, Asset, Keypair, Operation, type Transaction, TransactionBuilder, scValToNative, type xdr } from "@stellar/stellar-sdk";

export const XLM = 10_000_000n;
/** What every victim owns, in XLM. */
export const STAKE = 1_000n;
/** What an account may pay in one of its days without waiting, in XLM. */
export const BUDGET = 100n;

export interface LabNet {
  rpcUrl: string;
  passphrase: string;
  /** The contract of XLM. */
  token: string;
  factory: string;
  canaries: string[];
  wasm: { canary: string; market: string };
  /** The real `qs-verify`. A browser hasn't got it. */
  verifier?: VerifierTool;
}
/** Runs the separate verifier program on one request. */
export interface VerifierTool {
  keyHash: string;
  run(entry: Uint8Array, o: { sign: boolean; allow?: string; payees?: string[] }): Promise<{ text: string; entry?: Uint8Array }>;
}

export type Who = "thief" | "owner" | "guardians" | "anyone" | "agent" | "verifier" | "watchtower";
export interface Step {
  who: Who;
  what: string;
  /** `refused`: on chain, by the account. `said`: something that isn't a transaction. */
  result: "done" | "refused" | "said";
  error?: string;
  tx?: string;
}
export interface LaneResult {
  /** The account that is attacked. */
  account: string;
  steps: Step[];
  /** XLM that reached the thief, read from the ledger. */
  lost: number;
}

export const seed = (): Uint8Array => crypto.getRandomValues(new Uint8Array(32));
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const native = Asset.native();
export const xlm = (n: bigint): string => `${n / XLM}`;

export interface Guard extends Approver {
  signer: Keypair;
}
/** Two friends of the owner. */
export const guards = (): Guard[] => [Keypair.random(), Keypair.random()].map((signer) => ({ guardian: signer.publicKey(), salt: seed(), signer }));

export class Lane {
  readonly net: LabNet;
  readonly qs: QuantaSwitch;
  /** Pays all fees, so that what the thief gains is what the victim loses. */
  readonly payer: Keypair;
  readonly thief = Keypair.random();
  readonly steps: Step[] = [];
  readonly #onStep: (s: Step) => void;

  private constructor(net: LabNet, payer: Keypair, onStep: (s: Step) => void) {
    this.net = net;
    this.payer = payer;
    this.qs = QuantaSwitch.withFeeAccount(net.rpcUrl, net.passphrase, payer);
    this.#onStep = onStep;
  }

  static async open(net: LabNet, onStep: (s: Step) => void): Promise<Lane> {
    const lane = new Lane(net, Keypair.random(), onStep);
    for (let i = 1; ; i++) {
      try {
        await lane.qs.server.fundAddress(lane.payer.publicKey());
        break;
      } catch (e) {
        if (i === 5) throw e;
        await sleep(2_000 * i);
      }
    }
    await lane.create({ [lane.thief.publicKey()]: 2n });
    return lane;
  }

  // ---- the record

  #add(s: Step): void {
    this.steps.push(s);
    this.#onStep(s);
  }
  async did<T extends TxResult>(who: Who, what: string, r: Promise<T>): Promise<T> {
    const done = await r;
    this.#add({ who, what, result: "done", tx: done.hash });
    return done;
  }
  said(who: Who, what: string): void {
    this.#add({ who, what, result: "said" });
  }
  /** Sends a call that the account must refuse on chain with exactly this error. */
  async refused(who: Who, what: string, error: string, on: RescueAccount, call: AuthorizedCall, o: RescueEntries & { touches?: string[] } = {}): Promise<void> {
    const r = await landRefusal(this.qs.server, this.net.passphrase, this.payer, call, {
      names: on.names,
      touches: [on.id, ...(o.touches ?? this.net.canaries)],
      keys: rescueKeys(on.id, o),
      expect: error,
    });
    this.#add({ who, what, result: "refused", error: r.error, tx: r.hash });
  }

  // ---- the ledger

  async balance(who: string, token = this.net.token): Promise<bigint> {
    return scValToNative(await this.qs.read(token, "balance", [Address.fromString(who).toScVal()])) as bigint;
  }
  /** Waits for both clocks of a deadline. */
  async until(w: When): Promise<void> {
    for (;;) {
      const l = await this.qs.server.getLatestLedger();
      if (BigInt(l.closeTime) >= w.secs && l.sequence >= w.ledger) return;
      await sleep(2_000);
    }
  }
  /** Creates ordinary accounts, with this many XLM each. */
  async create(accounts: Record<string, bigint>): Promise<void> {
    await this.send(await this.classic(this.payer, Object.entries(accounts).map(([destination, n]) => Operation.createAccount({ destination, startingBalance: `${n}` }))));
  }
  async exists(who: string): Promise<boolean> {
    return this.qs.server.getAccount(who).then(
      () => true,
      () => false,
    );
  }
  /** An ordinary transaction, signed. `seconds: 0` never expires. */
  async classic(source: Keypair, ops: xdr.Operation[], seconds = 120): Promise<Transaction> {
    const b = new TransactionBuilder(await this.qs.server.getAccount(source.publicKey()), { fee: "100000", networkPassphrase: this.net.passphrase });
    for (const op of ops) b.addOperation(op);
    const tx = b.setTimeout(seconds).build();
    tx.sign(source);
    return tx;
  }
  pay(from: Keypair, to: string, amount: bigint, seconds?: number): Promise<Transaction> {
    return this.classic(from, [Operation.payment({ destination: to, asset: native, amount: `${amount}` })], seconds);
  }
  async send(tx: Transaction): Promise<TxResult> {
    const r = await sendAndWait(this.qs.server, tx);
    if (r.status !== "SUCCESS") throw new Error(`${toHex(tx.hash())}: ${r.status}`);
    return { hash: toHex(tx.hash()), value: undefined, fee: 0n, cpu: 0, bytes: 0 };
  }

  // ---- the victims

  /** An ordinary Stellar account: one key, which can do everything. */
  async ordinary(): Promise<Keypair> {
    const k = Keypair.random();
    // One XLM has to stay in it, and it pays its own fees.
    await this.create({ [k.publicKey()]: STAKE + 2n });
    return k;
  }

  /** A QuantaSwitch account and its haven. `shield` turns version 3 on. */
  async vault(o: { day: bigint; shield?: Partial<Shield>; friends?: Guard[]; canaries?: string[]; before?: (v: Victim) => Promise<void> }): Promise<Victim> {
    const v = new Victim(this, o.friends ?? []);
    const base: RescueInit = {
      pq: v.cold.ref,
      canaries: o.canaries ?? this.net.canaries,
      budgets: [{ token: this.net.token, per_day: BUDGET * XLM }],
      guardians: { commitments: [], threshold: 0, delay_days: 0 },
      helpers: [],
      code: { tag: "Pinned" },
      release_policy: ANY_RELEASE,
      hybrid_days: 1,
      day_secs: o.day,
    };
    const guardians = o.friends ? { commitments: o.friends.map(guardianCommitment), threshold: 2, delay_days: 2 } : base.guardians;
    if (o.friends) await this.create(Object.fromEntries(o.friends.map((g) => [g.guardian, 2n])));
    const r = await new RescueFactory(this.qs, this.net.factory).deployPair(seed(), { init: { ...base, guardians, classical: v.ed.rawPublicKey(), pq: v.pq.ref }, pq: v.pq }, { init: base, pq: v.cold });
    v.hot = r.hot;
    v.haven = r.haven;
    await this.qs.transfer(this.net.token, this.payer.publicKey(), v.hot.id, STAKE * XLM, this.payer);
    await o.before?.(v);
    if (o.shield) await v.hot.propose({ tag: "Shield", values: [{ ...NO_SHIELD, known_only: true, ...o.shield }] }, v.both);
    return v;
  }
}

/** Someone with a QuantaSwitch account. */
export class Victim {
  readonly #lane: Lane;
  readonly friends: Guard[];
  readonly ed = Keypair.random();
  readonly pq = PqKey.random();
  readonly cold = PqKey.random();
  hot!: RescueAccount;
  haven!: RescueAccount;

  constructor(lane: Lane, friends: Guard[]) {
    this.#lane = lane;
    this.friends = friends;
  }
  /** The Ed25519 key, the one that is easily stolen. */
  get hotKey(): RescueKey {
    return rescueKey.classical(this.ed);
  }
  get owner(): RescueKey {
    return rescueKey.owner(this.pq);
  }
  get both(): RescueKey {
    return rescueKey.both(this.ed, this.pq);
  }
  /** Signs a payment that leaves at once. */
  signPay(to: string, amount: bigint, key: RescueKey, validFor?: number): Promise<AuthorizedCall> {
    const { token } = this.#lane.net;
    return this.hot.sign(token, "transfer", transferArgs(this.hot.id, to, amount * XLM), key, { validFor });
  }
  signCall(fn: string, args: object, key: RescueKey, validFor?: number): Promise<AuthorizedCall> {
    return this.hot.sign(this.hot.id, fn, specs.rescue.funcArgsToScVals(fn, args), key, { validFor });
  }
  pay(to: string, amount: bigint, key: RescueKey): Promise<TxResult> {
    return this.hot.pay(this.#lane.net.token, to, amount * XLM, key);
  }
  queue(to: string, amount: bigint, key: RescueKey): Promise<TxResult & { id: bigint }> {
    return this.hot.queueTransfer(this.#lane.net.token, to, amount * XLM, key);
  }
  /** Names a second program that has to agree to anything dangerous. Two friends propose it, which takes seven days. */
  async addVerifier(key: PqKeyRef): Promise<TxResult> {
    const shield = (await this.hot.shield()) ?? NO_SHIELD;
    const change: Change = { tag: "Shield", values: [{ ...shield, witness: [{ key, flags: DANGER.all }] }] };
    await this.hot.byGuardians("propose", { change }, this.friends);
    const waits = (await this.hot.pending()).find((p) => p.change.tag === "Shield")!;
    await this.#lane.until(waits.ready);
    return this.hot.applyPending(waits.id);
  }
  /** Waits until item `id` may be executed. */
  async ready(id: bigint): Promise<void> {
    const item = (await this.hot.queue()).find((q) => q.id === id);
    if (!item) throw new Error(`nothing with number ${id} is waiting`);
    await this.#lane.until(item.ready);
  }
  /** Anyone may try to execute an item. Nobody signs that. */
  tryExecute(id: bigint): AuthorizedCall {
    return { func: invocation(this.hot.id, "execute_queued", specs.rescue.funcArgsToScVals("execute_queued", { id })), auth: [] };
  }
}
