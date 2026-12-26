import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { PqKey, fromHex, signWith, toHex } from "@quantaswitch/sdk";
import { Keypair } from "@stellar/stellar-sdk";

interface Saved {
  warning: string;
  account: string;
  fee_secret: string;
  classical_secret: string;
  pq_seed: string;
  sessions: Record<string, string>;
}

export interface SignedRescue {
  func: string;
  auth: string[];
  /** Hash of the ML-DSA key that it installs. */
  pq: string;
  /** The last ledger in which it can land. */
  until: number;
}

const DIR = process.env.QUANTA_HOME ?? ".quanta";

/** Testnet keys in a file only this user can read. The break-glass phrase is never stored. */
export class Wallet {
  readonly #path: string;
  readonly #data: Saved;

  private constructor(name: string, data: Saved) {
    if (!/^[\w-]+$/.test(name)) throw new Error("a wallet name may only use letters, digits, _ and -");
    this.#path = `${DIR}/${name}.json`;
    this.#data = data;
  }

  static create(name: string): Wallet {
    const w = new Wallet(name, {
      warning: "TESTNET ONLY. These secrets are not encrypted.",
      account: "",
      fee_secret: Keypair.random().secret(),
      classical_secret: Keypair.random().secret(),
      pq_seed: toHex(crypto.getRandomValues(new Uint8Array(32))),
      sessions: {},
    });
    if (existsSync(w.#path)) throw new Error(`${w.#path} already exists. Choose another --wallet name.`);
    return w;
  }

  static open(name: string): Wallet {
    const w = new Wallet(name, {} as Saved);
    if (!existsSync(w.#path)) throw new Error(`no wallet at ${w.#path}. Run: npm run quanta -- init --wallet ${name}`);
    return new Wallet(name, JSON.parse(readFileSync(w.#path, "utf8")));
  }

  save(): void {
    mkdirSync(DIR, { recursive: true, mode: 0o700 });
    writeFileSync(this.#path, `${JSON.stringify(this.#data, null, 2)}\n`, { mode: 0o600 });
    chmodSync(this.#path, 0o600);
  }

  get account() {
    return this.#data.account;
  }
  set account(id: string) {
    this.#data.account = id;
  }
  get payer() {
    return Keypair.fromSecret(this.#data.fee_secret);
  }
  get classical() {
    return Keypair.fromSecret(this.#data.classical_secret);
  }
  get pq() {
    return PqKey.fromSeed(fromHex(this.#data.pq_seed));
  }
  /**
   * The next ML-DSA key. It is on disk before any transaction uses it, and a
   * retry gets the same key: the first attempt may have landed after all, and
   * then this file holds the only copy of the live key.
   */
  nextPq(): PqKey {
    if (!existsSync(this.#staged))
      writeFileSync(this.#staged, `${toHex(crypto.getRandomValues(new Uint8Array(32)))}\n`, { mode: 0o600, flag: "wx" });
    return PqKey.fromSeed(this.#stagedSeed());
  }
  /** Makes the staged key current, once the chain says that it is. */
  promote(pqHash: string | undefined): void {
    if (!existsSync(this.#staged) || toHex(PqKey.fromSeed(this.#stagedSeed()).ref.pk_hash) !== pqHash) return;
    this.#data.pq_seed = toHex(this.#stagedSeed());
    this.save();
    rmSync(this.#staged);
  }
  /**
   * The one call that the break-glass sheet has signed. Two different ones
   * would let others forge a third, so a retry sends this again.
   */
  get rescue(): SignedRescue | undefined {
    return existsSync(this.#rescue) ? (JSON.parse(readFileSync(this.#rescue, "utf8")) as SignedRescue) : undefined;
  }
  set rescue(r: SignedRescue) {
    writeFileSync(this.#rescue, `${JSON.stringify(r)}\n`, { mode: 0o600, flag: "wx" });
  }
  /** Once it has landed. */
  rescued(): void {
    rmSync(this.#rescue, { force: true });
  }
  get #rescue() {
    return `${this.#path}.signed-rescue`;
  }
  get #staged() {
    return `${this.#path}.next-pq-seed`;
  }
  #stagedSeed(): Uint8Array {
    return fromHex(readFileSync(this.#staged, "utf8").trim());
  }
  addSession(id: number, key: Keypair) {
    this.#data.sessions[id] = key.secret();
    this.save();
  }

  /** The strongest signature the phase and lockdown need. */
  adminSigner(phase: number, lockdown: string) {
    if (phase === 0) return signWith.classical(this.classical);
    if (phase === 3 || lockdown !== "None") return signWith.pq(this.pq);
    return signWith.hybrid(this.classical, this.pq);
  }
  sessionSigner(id: number) {
    const secret = this.#data.sessions[id];
    if (!secret) throw new Error(`this wallet has no key for session ${id}`);
    return signWith.session(id, Keypair.fromSecret(secret));
  }
}
