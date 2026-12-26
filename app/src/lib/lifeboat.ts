/** The Lifeboat in the browser: board with your own wallet, or sink a test account on purpose. */
import { ANY_RELEASE, type Boat, LIFEBOAT_ERRORS, Lifeboat, type LifeboatAlarm, type LifeboatPlan, type Load, NotRefused, PqKey, QuantaSwitch, RescueFactory, type TxSigner, boatKeys, demoKey, deploySimulationCanary, invocation, landRefusal, specs } from "@quantaswitch/sdk";
import { Address, Keypair, StrKey, scValToNative } from "@stellar/stellar-sdk";
import { signWithWallet } from "./account.ts";
import { PASSPHRASE, RPC_URL, XLM, d } from "./config.ts";
import { fund, reader, server, visitorClient } from "./net.ts";
import { step } from "./store.ts";

const REAL = [d.canary_ed25519, d.canary_p256];
const ID = d.v2.lifeboat;
const viaReader = new Lifeboat(reader, ID, d.native_token);
const holds = async (id: string) => scValToNative(await reader.read(d.native_token, "balance", [Address.fromString(id).toScVal()])) as bigint;

// ---- your own account ---------------------------------------------------------

export interface Aboard {
  owner: string;
  boat?: Boat;
  alarm?: LifeboatAlarm;
  /** What would be carried over right now. */
  cargo: Load[];
  /** Ledgers until the permission runs out. */
  left: number;
}
export async function look(owner: string): Promise<Aboard> {
  if (!StrKey.isValidEd25519PublicKey(owner)) throw new Error("That isn't an ordinary account. Its address starts with G.");
  const [boat, latest] = await Promise.all([viaReader.boat(owner), server.getLatestLedger()]);
  if (!boat) return { owner, cargo: [], left: 0 };
  const [alarm, cargo] = await Promise.all([viaReader.alarm(owner), viaReader.cargo(owner, boat.tokens)]);
  return { owner, boat, alarm, cargo, left: boat.until - latest.sequence };
}

export interface Wishes {
  haven: string;
  crew: string[];
  crewNeeded: number;
  rewardBps: number;
}
const byWallet = (owner: string) => {
  const signer: TxSigner = { address: owner, sign: (tx) => signWithWallet(owner, tx) };
  return new Lifeboat(QuantaSwitch.withFeeAccount(RPC_URL, PASSPHRASE, signer), ID, d.native_token);
};

/** The wallet signs one transaction, which holds the plan and the permission. */
export async function board(owner: string, w: Wishes): Promise<string> {
  if (!StrKey.isValidContract(w.haven)) throw new Error("The haven has to be a contract account. Its address starts with C.");
  const wrong = w.crew.find((c) => !StrKey.isValidEd25519PublicKey(c) && !StrKey.isValidContract(c));
  if (wrong) throw new Error(`"${wrong}" isn't a Stellar address.`);
  const plan: LifeboatPlan = { haven: w.haven, canaries: REAL, crew: w.crew, crew_needed: w.crewNeeded, reward_bps: w.rewardBps };
  return (await byWallet(owner).board(owner, plan)).hash;
}
export const leave = async (owner: string): Promise<string> => (await byWallet(owner).leave(owner)).hash;
/** Whoever has this page open can save anybody. */
export async function carry(a: Aboard): Promise<string> {
  const { key, qs } = await visitorClient();
  return (await new Lifeboat(qs, ID, d.native_token).evacuate(a.owner, a.cargo, key.publicKey())).hash;
}

// ---- sinking on purpose -------------------------------------------------------

export interface Purse {
  owner: bigint;
  haven: bigint;
  reward: bigint;
}
export interface Told {
  text: string;
  hash: string;
  refusal?: string;
}

const REWARD_BPS = 50;

export class Voyage {
  readonly owner: string;
  readonly haven: string;
  readonly #canary: string;
  readonly #stranger: Keypair;
  readonly #qs: QuantaSwitch;
  readonly #tell: (t: Told) => void;
  #reward = 0n;

  private constructor(owner: string, haven: string, canary: string, stranger: Keypair, qs: QuantaSwitch, tell: (t: Told) => void) {
    this.owner = owner;
    this.haven = haven;
    this.#canary = canary;
    this.#stranger = stranger;
    this.#qs = qs;
    this.#tell = tell;
  }

  /** An ordinary owner boards and goes to bed. Their key isn't kept. */
  static async begin(tell: (t: Told) => void): Promise<Voyage> {
    const { key: stranger, qs } = await visitorClient();
    const [owner, pq] = [Keypair.random(), PqKey.random()];
    step("Making an ordinary account");
    await fund(owner.publicKey());
    step("Building its haven, which has a post-quantum key");
    const init = { pq: pq.ref, canaries: [], budgets: [{ token: d.native_token, per_day: 100n * XLM }], guardians: { commitments: [], threshold: 0, delay_days: 0 }, helpers: [], code: { tag: "Pinned" as const }, release_policy: ANY_RELEASE, hybrid_days: 1, day_secs: 86_400n };
    const made = await new RescueFactory(qs, d.v2.factory).deploy(crypto.getRandomValues(new Uint8Array(32)), init, pq);
    tell({ text: "A haven with an ML-DSA key", hash: made.hash });
    step("Putting up a canary that can be tripped on purpose");
    const { canary, tx } = await deploySimulationCanary(qs, d.wasm.canary, d.native_token);
    tell({ text: "A canary marked SIMULATION, whose key is public", hash: tx.hash });
    step("The owner boards");
    const own = new Lifeboat(QuantaSwitch.withFeeAccount(RPC_URL, PASSPHRASE, owner), ID, d.native_token);
    const plan = { haven: made.account.id, canaries: [...REAL, canary.id], crew: [], crew_needed: 0, reward_bps: REWARD_BPS };
    tell({ text: "The owner signs once and boards. The money stays in their account", hash: (await own.board(owner.publicKey(), plan)).hash });
    return new Voyage(owner.publicKey(), made.account.id, canary.id, stranger, qs, tell);
  }

  async purse(): Promise<Purse> {
    const [owner, haven] = await Promise.all([holds(this.owner), holds(this.haven)]);
    return { owner, haven, reward: this.#reward };
  }
  get #boat() {
    return new Lifeboat(this.#qs, ID, d.native_token);
  }

  /** Lands on chain, and is refused there. */
  async tooEarly(): Promise<void> {
    step("A stranger tries to move the money");
    const args = specs.lifeboat.funcArgsToScVals("evacuate", { owner: this.owner, loads: [{ token: d.native_token, amount: XLM }], rescuer: this.#stranger.publicKey() });
    try {
      const r = await landRefusal(server, PASSPHRASE, this.#stranger, { func: invocation(ID, "evacuate", args), auth: [] }, {
        names: LIFEBOAT_ERRORS,
        touches: [ID, ...REAL, this.#canary],
        keys: boatKeys(ID, this.owner),
      });
      this.#tell({ text: "A stranger tries to move the money while nothing is wrong", hash: r.hash, refusal: r.error });
    } catch (e) {
      throw e instanceof NotRefused ? new Error("The canary has tripped already.") : e;
    }
  }
  async breakIt(): Promise<void> {
    step("Forging an Ed25519 signature");
    const canary = this.#qs.canary(this.#canary);
    const finder = this.#stranger.publicKey();
    this.#tell({ text: "SIMULATION: an Ed25519 signature is forged, and the canary trips", hash: (await canary.trip(finder, demoKey().sign(await canary.messageFor(finder)))).hash });
  }
  async rescue(): Promise<void> {
    step("A stranger carries the money over");
    const cargo = await this.#boat.cargo(this.owner, [d.native_token]);
    const r = await this.#boat.evacuate(this.owner, cargo, this.#stranger.publicKey());
    this.#reward = (cargo[0]!.amount * BigInt(REWARD_BPS)) / 10_000n;
    this.#tell({ text: "A stranger, who has no key of the owner's, carries everything to the haven", hash: r.hash });
  }
}
