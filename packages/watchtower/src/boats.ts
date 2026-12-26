/**
 * Looks after ordinary `G…` accounts that boarded the Lifeboat. When a canary
 * trips or the crew calls distress, it carries their money to their own haven.
 * That takes no permission, so any number of these can run, and it doesn't
 * matter which one arrives first.
 */
import { type LifeboatAlarm, type Load, Lifeboat, type QuantaSwitch, boatKeys } from "@quantaswitch/sdk";
import { type Retry, act } from "./act.ts";
import type { Store } from "./types.ts";

export interface BoatState {
  owner: string;
  haven: string;
  alarm: LifeboatAlarm;
  /** What could be carried over right now. */
  cargo: Load[];
  /** The last ledger of the allowances. */
  until: number;
  /** The last ledger before the plan is archived. */
  liveUntil: number;
}
export interface BoatChain {
  now(): Promise<{ ledger: number }>;
  /** `undefined` for an owner who left. */
  boat(owner: string): Promise<BoatState | undefined>;
  /** Each returns the transaction hash. */
  evacuate(owner: string, load: Load): Promise<string>;
  keepAlive(owner: string): Promise<string>;
}

const DAY = 17_280;

export class Lookout {
  readonly #chain: BoatChain;
  readonly #store: Store;
  readonly #o: Retry & { renewWarning: number; ttlThreshold: number };
  constructor(chain: BoatChain, store: Store, options: Partial<Retry & { renewWarning: number; ttlThreshold: number }> = {}) {
    this.#chain = chain;
    this.#store = store;
    this.#o = { retries: 3, retryDelayMs: 2_000, renewWarning: 21 * DAY, ttlThreshold: 25 * DAY, ...options };
  }

  async reconcile(): Promise<void> {
    const owners = this.#store.boats();
    if (owners.length === 0) return;
    const { ledger } = await this.#chain.now();
    for (const owner of owners) {
      // One account that can't be read must not keep the others from leaving.
      const b = await this.#chain.boat(owner).catch((e: unknown) => void console.error(`could not read the lifeboat of ${owner}:`, e));
      if (b) await this.#look(b, ledger);
    }
  }

  async #look(b: BoatState, ledger: number): Promise<void> {
    const { owner, alarm } = b;
    if (alarm.tag !== "Calm") {
      // One by one: a token that can't be moved must not keep the others here.
      for (const load of b.cargo) await this.#save(b, alarm, load);
      return;
    }
    const left = b.until - ledger;
    if (left < this.#o.renewWarning)
      this.#store.queueAlert({
        key: `renew:${owner}:${b.until}`,
        account: owner,
        severity: left < 7 * DAY ? "critical" : "warning",
        text: left > 0 ? `The lifeboat of ${owner} runs out in about ${Math.ceil(left / DAY)} days. Board again to renew it.` : `The lifeboat of ${owner} has run out. Nobody can save this account until it boards again.`,
      });
    if (b.liveUntil - ledger < this.#o.ttlThreshold) await act(this.#store, this.#o, owner, "keep_alive", () => this.#chain.keepAlive(owner));
  }

  async #save(b: BoatState, alarm: LifeboatAlarm, first: Load): Promise<void> {
    const { owner, haven } = b;
    let load: Load | undefined = first;
    let hash = "";
    const run = async () => {
      // Another lookout may have been faster, or the owner has spent something.
      load ??= (await this.#chain.boat(owner))?.cargo.find((l) => l.token === first.token);
      const now = load;
      load = undefined;
      return (hash = now ? await this.#chain.evacuate(owner, now) : "somebody else did");
    };
    const why = alarm.tag === "CanaryTripped" ? `the canary ${alarm.values[0]} tripped` : "its crew called distress";
    const done = await act(this.#store, this.#o, owner, "evacuate", run, why);
    if (done)
      this.#store.queueAlert({ key: `saved:${owner}:${hash}`, account: owner, severity: "critical", text: `Lifeboat: the money of ${owner} is in its haven ${haven}, because ${why}. Transaction: ${hash}` });
  }
}

export class RpcBoats implements BoatChain {
  readonly #qs: QuantaSwitch;
  readonly #boat: Lifeboat;
  readonly #me: string;
  /** `me` receives the reward, where an owner offers one. */
  constructor(qs: QuantaSwitch, id: string, lumens: string, me: string) {
    this.#qs = qs;
    this.#boat = new Lifeboat(qs, id, lumens);
    this.#me = me;
  }
  async now() {
    return { ledger: (await this.#qs.server.getLatestLedger()).sequence };
  }
  async boat(owner: string): Promise<BoatState | undefined> {
    const boat = await this.#boat.boat(owner);
    if (!boat) return undefined;
    const [alarm, cargo, entry] = await Promise.all([this.#boat.alarm(owner), this.#boat.cargo(owner, boat.tokens), this.#qs.server.getLedgerEntries(boatKeys(this.#boat.id, owner)[0])]);
    return { owner, haven: boat.plan.haven, alarm, cargo, until: boat.until, liveUntil: entry.entries[0]?.liveUntilLedgerSeq ?? 0 };
  }
  async evacuate(owner: string, load: Load) {
    return (await this.#boat.evacuate(owner, [load], this.#me)).hash;
  }
  async keepAlive(owner: string) {
    return (await this.#boat.keepAlive(owner)).hash;
  }
}
