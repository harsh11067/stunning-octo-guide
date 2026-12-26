import { act } from "./act.ts";
import type { Alert, AlertSink, Chain, Store } from "./types.ts";

export * from "./boats.ts";
export * from "./sentinel.ts";
export * from "./types.ts";

export interface Options {
  /** Extend an account's TTL when fewer ledgers than this remain. */
  ttlThreshold: number;
  /** Warn this many ledgers before the classical sunset. */
  sunsetWarning: number;
  pageLimit: number;
  retries: number;
  retryDelayMs: number;
  /**
   * Canaries whose key provably has no owner. Anyone can deploy a canary for a
   * key they hold, so only these justify saying that Ed25519 is broken.
   */
  trustedCanaries: string[];
  /** Looks after the v2 accounts in the same store. */
  sentinel?: { reconcile(): Promise<void> };
  /** Looks after ordinary accounts in the Lifeboat. */
  lookout?: { reconcile(): Promise<void> };
}
export const DEFAULTS: Options = {
  ttlThreshold: 20 * 17_280,
  sunsetWarning: 30 * 17_280,
  pageLimit: 1_000,
  retries: 3,
  retryDelayMs: 2_000,
  trustedCanaries: [],
};

/**
 * Watches every known account. Events are only a fast path: each tick also
 * reads the accounts' state, because event streams can have gaps and a missed
 * `recovery_initiated` is an unvetoed takeover.
 */
export class Watchtower {
  readonly #chain: Chain;
  readonly #store: Store;
  readonly #sinks: AlertSink[];
  readonly #o: Options;

  constructor(chain: Chain, store: Store, sinks: AlertSink[], options: Partial<Options> = {}) {
    this.#chain = chain;
    this.#store = store;
    this.#sinks = sinks;
    this.#o = { ...DEFAULTS, ...options };
  }

  async tick(): Promise<void> {
    await this.ingest();
    // One that fails must not keep the others from saving somebody. Ordinary
    // accounts come first: nothing else slows down who forges their key.
    const failed: unknown[] = [];
    for (const watch of [this.#o.lookout, this, this.#o.sentinel]) await watch?.reconcile().catch((e: unknown) => failed.push(e));
    await this.#deliver();
    if (failed.length > 0) throw failed.length === 1 ? failed[0] : new AggregateError(failed, "several checks failed");
  }

  /** Reads all events since the last tick, and says so if some are gone. */
  async ingest(): Promise<void> {
    const { oldestLedger, latestLedger } = await this.#chain.health();
    const done = this.#store.lastLedger();
    let from = done === undefined ? oldestLedger : done + 1;
    if (from < oldestLedger) {
      this.#alert({
        key: `gap:${from}-${oldestLedger - 1}`,
        severity: "critical",
        text: `GAP: events of ledgers ${from} to ${oldestLedger - 1} are gone. Known accounts are checked from state; accounts created in the gap must be registered by hand.`,
      });
      from = oldestLedger;
    }
    // An empty page is not the end: a node scans a bounded range per request.
    let cursor: string | undefined;
    while (from <= latestLedger) {
      const page = await this.#chain.events(cursor ?? from, this.#o.pageLimit);
      for (const e of page.events) {
        if (e.kind === "account_created") this.#store.addAccount(e.account);
        else if (e.kind === "vault_created") this.#store.addVault(e.account);
        else {
          if (e.kind === "boarded") this.#store.addBoat(e.account);
          this.#store.audit(e);
        }
      }
      if (page.scannedTo >= latestLedger && page.events.length < this.#o.pageLimit) break;
      if (page.cursor === cursor) throw new Error("the event cursor is not advancing");
      cursor = page.cursor;
    }
    // Saved last: a crash repeats work instead of skipping it.
    this.#store.setLastLedger(Math.max(latestLedger, done ?? 0));
  }

  /** Compares every account's state with what it should be, and acts. */
  async reconcile(): Promise<void> {
    const { latestLedger } = await this.#chain.health();
    const accounts = await this.#chain.accounts(this.#store.accounts());
    const canaries = [...new Set([...this.#o.trustedCanaries, ...accounts.flatMap((a) => a.canaries)])];
    const [tripped, live] = await Promise.all([this.#chain.tripped(canaries), this.#chain.lifetimes(canaries)]);
    for (const c of canaries) {
      const until = live[c];
      // Accounts treat a canary they can't read as if it might have tripped.
      if (until === undefined)
        this.#alert({ key: `gone:${c}:${Math.floor(latestLedger / 17_280)}`, severity: "critical", text: `Canary ${c} can't be found on chain. Either it was archived, or the network was reset. Accounts that chose it may refuse Ed25519 until it is restored.` });
      else if (until - latestLedger < this.#o.ttlThreshold) await this.#act(c, "extend", () => this.#chain.extendTtl(c));
    }
    for (const c of tripped)
      this.#alert(
        this.#o.trustedCanaries.includes(c)
          ? { key: `canary:${c}`, severity: "critical", text: `QUANTUM CANARY ${c} HAS TRIPPED. Someone forged an Ed25519 signature: treat every G-address as compromised.` }
          : { key: `canary:${c}`, severity: "warning", text: `Canary ${c} has tripped. It is not a canary we vouch for, so this may be a simulation. Accounts that chose it go into lockdown.` },
      );

    for (const a of accounts) {
      if (a.recovery) {
        const left = a.recovery.executeAfter - latestLedger;
        this.#alert({
          key: `recovery:${a.id}:${a.recovery.newPkHash}:${a.recovery.executeAfter}`,
          account: a.id,
          severity: "critical",
          text: `Recovery started on ${a.id}. Veto before ledger ${a.recovery.executeAfter} (${left} ledgers left) if this wasn't you.`,
        });
      }
      const sunsetIn = a.sunset === undefined ? Infinity : a.sunset - latestLedger;
      const armed = a.phase > 0;
      const due = armed && (sunsetIn <= 0 || a.canaries.some((c) => tripped.has(c)));
      if (due && (a.lockdown === "None" || a.lockdown === "OwnerPanic"))
        await this.#act(a.id, "sync", () => this.#chain.sync(a.id));
      else if (a.lockdown !== "None")
        this.#alert({ key: `lockdown:${a.id}:${a.lockdown}`, account: a.id, severity: "critical", text: `${a.id} is in lockdown: ${a.lockdown}.` });
      if (armed && a.lockdown === "None" && a.phase < 3 && sunsetIn > 0 && sunsetIn < this.#o.sunsetWarning)
        this.#alert({ key: `sunset:${a.id}:${a.sunset}`, account: a.id, severity: "warning", text: `${a.id}: Ed25519 stops working at ledger ${a.sunset}. Finish the migration before then.` });
      for (const l of a.allowances)
        if (l.spent * 5n > l.perPeriod * 4n)
          this.#alert({ key: `allowance:${a.id}:${l.token}:${l.windowStart}`, account: a.id, severity: "warning", text: `${a.id} has used over 80% of its classical allowance for ${l.token}.` });
      if (a.liveUntil - latestLedger < this.#o.ttlThreshold) await this.#act(a.id, "extend", () => this.#chain.extendTtl(a.id));
    }
  }

  /** One failing account must not stop the others from being protected. */
  #act(account: string, what: string, run: () => Promise<string>): Promise<boolean> {
    return act(this.#store, this.#o, account, what, run);
  }

  #alert(a: Alert): void {
    this.#store.queueAlert(a);
  }

  /** An alert counts as delivered only once every sink has accepted it. */
  async #deliver(): Promise<void> {
    for (const a of this.#store.pendingAlerts()) {
      const sent = await Promise.allSettled(this.#sinks.map((s) => s(a)));
      if (sent.every((s) => s.status === "fulfilled")) this.#store.markDelivered(a.key);
      else for (const s of sent) if (s.status === "rejected") console.error(`alert ${a.key} was not delivered:`, s.reason);
    }
  }
}
