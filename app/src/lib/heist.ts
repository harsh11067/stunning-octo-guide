/**
 * A theft, played for real on testnet. The page owns a throwaway v2 account and
 * also plays the thief, who holds its genuine Ed25519 key. The account runs on
 * a fast clock, where a "day" lasts 20 seconds, so that three days of waiting
 * fit into a minute. Nothing here is stored: the keys die with the page.
 */
import {
  type AuthorizedCall,
  By,
  type Change,
  NotRefused,
  PqKey,
  type QuantaSwitch,
  type RescueAccount,
  RescueFactory,
  type RescueInit,
  type RescueKey,
  WotsKey,
  guardianCommitment,
  invocation,
  landRefusal,
  reached,
  rescueKey,
  rescueKeys,
  specs,
  transferArgs,
  ANY_RELEASE,
} from "@quantaswitch/sdk";
import { Address, Keypair, Operation, TransactionBuilder, scValToNative } from "@stellar/stellar-sdk";
import { PASSPHRASE, XLM, d, xlm } from "./config.ts";
import { server, visitorClient } from "./net.ts";
import { step } from "./store.ts";

/** Seconds in a day of the drill. */
export const DRILL_DAY = 20;
const TOTAL = 1_000n * XLM;
const INSTANT = 100n * XLM;

export interface HeistEvent {
  who: "thief" | "you" | "setup";
  text: string;
  hash: string;
  /** The contract's error, if it refused. */
  refusal?: string;
}
/** Where the 1,000 XLM are, in stroops. They always add up. */
export interface Board {
  account: bigint;
  waiting: bigint;
  haven: bigint;
  thief: bigint;
  /** The theft on its way, and when it may leave (browser time, ms). */
  item?: { id: bigint; leavesAt: number };
  frozenUntil?: number;
}
export type Defence = "stop" | "cancel" | "guardian" | "haven";

interface Guardian {
  guardian: string;
  salt: Uint8Array;
  signer: Keypair;
}
const random = () => crypto.getRandomValues(new Uint8Array(32));

export class Heist {
  readonly hot: RescueAccount;
  readonly haven: RescueAccount;
  readonly #qs: QuantaSwitch;
  readonly #payer: Keypair;
  readonly #ed: Keypair;
  readonly #pq: PqKey;
  readonly #guardian: Guardian;
  readonly #thief: Keypair;
  readonly #tell: (e: HeistEvent) => void;

  private constructor(o: { hot: RescueAccount; haven: RescueAccount; qs: QuantaSwitch; payer: Keypair; ed: Keypair; pq: PqKey; guardian: Guardian; thief: Keypair; tell: (e: HeistEvent) => void }) {
    this.hot = o.hot;
    this.haven = o.haven;
    this.#qs = o.qs;
    this.#payer = o.payer;
    this.#ed = o.ed;
    this.#pq = o.pq;
    this.#guardian = o.guardian;
    this.#thief = o.thief;
    this.#tell = o.tell;
  }

  static async open(tell: (e: HeistEvent) => void): Promise<Heist> {
    const { key: payer, qs } = await visitorClient();
    const [ed, thief, g1, g2] = [Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random()];
    const [pq, cold] = [PqKey.random(), PqKey.random()];

    step("Hiring two guardians and a thief");
    const source = await server.getAccount(payer.publicKey());
    const crew = new TransactionBuilder(source, { fee: "10000", networkPassphrase: PASSPHRASE }).setTimeout(120);
    for (const k of [thief, g1, g2]) crew.addOperation(Operation.createAccount({ destination: k.publicKey(), startingBalance: "5" }));
    const tx = crew.build();
    tx.sign(payer);
    const sent = await server.sendTransaction(tx);
    if (sent.status === "ERROR") throw new Error(`The network refused the setup: ${sent.errorResult?.result.type}`);
    const done = await server.pollTransaction(sent.hash, { attempts: 30 });
    if (done.status !== "SUCCESS") throw new Error("The setup didn't land. Try again.");

    step("Building the account and its haven");
    const guards = [g1, g2].map((signer) => ({ guardian: signer.publicKey(), salt: random(), signer }));
    const base: RescueInit = {
      pq: cold.ref,
      canaries: [d.canary_ed25519, d.canary_p256],
      budgets: [{ token: d.native_token, per_day: INSTANT }],
      guardians: { commitments: guards.map(guardianCommitment), threshold: 2, delay_days: 2 },
      helpers: [],
      code: { tag: "Pinned" },
      release_policy: ANY_RELEASE,
      hybrid_days: 1,
      day_secs: BigInt(DRILL_DAY),
    };
    const hot = { ...base, classical: ed.rawPublicKey(), pq: pq.ref, breakglass_root: WotsKey.fromSeed(random()).root };
    const pair = await new RescueFactory(qs, d.v2.factory).deployPair(random(), { init: hot, pq }, { init: base, pq: cold });
    tell({ who: "setup", text: "An account and its haven, born in one transaction", hash: pair.hash });
    step("Putting 1,000 test XLM in");
    const filled = await qs.transfer(d.native_token, payer.publicKey(), pair.hot.id, TOTAL, payer);
    tell({ who: "setup", text: "1,000 test XLM in the account", hash: filled.hash });
    return new Heist({ hot: pair.hot, haven: pair.haven, qs, payer, ed, pq, guardian: guards[0]!, thief, tell });
  }

  async board(): Promise<Board> {
    const balance = async (id: string) => scValToNative(await this.#qs.read(d.native_token, "balance", [Address.fromString(id).toScVal()])) as bigint;
    const [held, haven, queue, config, latest] = await Promise.all([balance(this.hot.id), balance(this.haven.id), this.hot.queue(), this.hot.config(), server.getLatestLedger()]);
    const now = { secs: BigInt(latest.closeTime), ledger: latest.sequence };
    // Deadlines are in the network's time, which may differ from this computer's.
    const local = (secs: bigint) => Date.now() + Number(secs - now.secs) * 1_000;
    const item = queue.find((q) => q.to === this.#thief.publicKey());
    const waiting = item?.amount ?? 0n;
    return {
      account: held - waiting,
      waiting,
      haven,
      thief: TOTAL - held - haven,
      item: item && { id: item.id, leavesAt: local(item.ready.secs) },
      frozenUntil: reached(config.freeze.until, now) ? undefined : local(config.freeze.until.secs),
    };
  }

  get #stolen(): RescueKey {
    return rescueKey.classical(this.#ed);
  }
  get #mine(): RescueKey {
    return rescueKey.owner(this.#pq);
  }

  // ---- the thief ----

  /** Lands a refusal, or lets the call through if nobody stopped it. */
  async #attempt(text: string, call: AuthorizedCall): Promise<boolean> {
    try {
      const r = await landRefusal(server, PASSPHRASE, this.#payer, call, {
        names: this.hot.names,
        touches: [this.hot.id, d.native_token, d.canary_ed25519, d.canary_p256],
        keys: rescueKeys(this.hot.id),
      });
      this.#tell({ who: "thief", text, hash: r.hash, refusal: r.error });
      return false;
    } catch (e) {
      if (!(e instanceof NotRefused)) throw e;
      this.#tell({ who: "thief", text, hash: (await this.#qs.submitter.submit(call)).hash });
      return true;
    }
  }
  #pay(n: bigint) {
    return this.hot.sign(d.native_token, "transfer", transferArgs(this.hot.id, this.#thief.publicKey(), n), this.#stolen);
  }

  /** What a thief with your Ed25519 key does in the first minute. */
  async rob(): Promise<void> {
    step("The thief tries to take everything");
    await this.#attempt("Pays all 1,000 XLM to themself", await this.#pay(TOTAL));
    step("The thief takes what goes at once");
    const quick = await this.hot.pay(d.native_token, this.#thief.publicKey(), INSTANT, this.#stolen);
    this.#tell({ who: "thief", text: `Takes ${xlm(INSTANT)} XLM, all that may leave at once today`, hash: quick.hash });
    step("The thief queues the rest");
    const rest = await this.hot.queueTransfer(d.native_token, this.#thief.publicKey(), TOTAL - INSTANT, this.#stolen);
    this.#tell({ who: "thief", text: `Queues the other ${xlm(TOTAL - INSTANT)} XLM, because there is no other way out`, hash: rest.hash });
  }

  /** Resolves to whether the money left. */
  async collect(id: bigint): Promise<boolean> {
    step("The thief comes to collect");
    const func = invocation(this.hot.id, "execute_queued", specs.rescue.funcArgsToScVals("execute_queued", { id }));
    return this.#attempt("Comes to collect the queued payment", { func, auth: [] });
  }

  async despair(): Promise<void> {
    step("The thief tries to redirect the haven");
    const change: Change = { tag: "Haven", values: [this.#thief.publicKey()] };
    const args = specs.rescue.funcArgsToScVals("propose", { by: By.owner, change });
    await this.#attempt("Tries to make themself the haven", await this.hot.sign(this.hot.id, "propose", args, this.#stolen));
  }

  // ---- you ----

  async defend(how: Defence, id?: bigint): Promise<void> {
    const say = (text: string, hash: string) => this.#tell({ who: "you", text, hash });
    if (how === "stop") {
      step("Saying it wasn't you");
      say("It wasn't me: payment called off, old signatures void, account frozen for a day", (await this.hot.itWasntMe(this.#mine)).hash);
    } else if (how === "cancel") {
      step("Calling off the payment");
      say("Payment called off", (await this.hot.cancel(id!, this.#mine)).hash);
    } else if (how === "guardian") {
      step("A guardian freezes the account");
      say("One guardian froze the account for a day", (await this.hot.byGuardians("freeze", {}, [this.#guardian])).hash);
    } else {
      step("Moving everything to the haven");
      say("Everything left is in the haven, whose key was never on this device", (await this.hot.sweepToHaven([d.native_token], this.#mine)).hash);
    }
  }
}
