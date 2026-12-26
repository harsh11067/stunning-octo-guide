import { type AuthorizedCall, authorizer } from "@quantaswitch/sdk";
import { Address } from "@stellar/stellar-sdk";

export class Refused extends Error {
  readonly status: 400 | 403 | 429;
  readonly code: string;
  constructor(status: 400 | 403 | 429, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface PolicyOptions {
  /** Contracts anyone may call: factory, canaries, token contracts. */
  allow: string[];
  /** Is this contract a genuine `quanta-account`? Decided by its wasm hash. */
  isAccount: (id: string) => Promise<boolean>;
  /** Stroops each account, and each client IP, may cost the sponsor per day. */
  dailyBudget: bigint;
  /** The most that one transaction may cost. Held back until its real cost is known. */
  maxFee: bigint;
  requestsPerMinute: number;
  now?: () => number;
}

const DAY = 86_400_000;

/** Decides what the sponsor pays for. It can't authorize anything for a user. */
export class Policy {
  readonly #o: PolicyOptions;
  readonly #allow: Set<string>;
  readonly #spent = new Map<string, { day: number; stroops: bigint }>();
  readonly #hits = new Map<string, { minute: number; count: number }>();

  constructor(options: PolicyOptions) {
    this.#o = options;
    this.#allow = new Set(options.allow);
  }

  #now(): number {
    return (this.#o.now ?? Date.now)();
  }

  rateLimit(ip: string): void {
    const minute = Math.floor(this.#now() / 60_000);
    const seen = this.#hits.get(ip);
    const count = seen?.minute === minute ? seen.count + 1 : 1;
    if (this.#hits.size > 10_000) this.#hits.clear();
    this.#hits.set(ip, { minute, count });
    if (count > this.#o.requestsPerMinute) throw new Refused(429, "RateLimited", "too many requests, try again in a minute");
  }

  /**
   * Refuses the call, or counts the most it can cost against everyone it is
   * for. That happens here, in one step with the check, or many requests at
   * once would all find the same budget unused. Returns a function that puts
   * the real cost in its place.
   */
  async admit(call: AuthorizedCall, ip: string): Promise<(cost: bigint) => void> {
    if (call.func.type !== "hostFunctionTypeInvokeContract")
      throw new Refused(403, "NotSponsored", "only contract calls are sponsored");
    const target = Address.fromScAddress(call.func.invokeContract.contractAddress).toString();
    if (!this.#allow.has(target) && !(await this.#o.isAccount(target)))
      throw new Refused(403, "NotSponsored", `${target} is not a sponsored contract`);

    const parties = new Set<string>([`ip:${ip}`]);
    for (const entry of call.auth) {
      const who = authorizer(entry);
      // Source-account credentials would act with the sponsor's own authority.
      if (who === undefined) throw new Refused(403, "NotSponsored", "source-account credentials are not accepted");
      parties.add(who);
    }
    for (const p of parties)
      if (this.#used(p) >= this.#o.dailyBudget) throw new Refused(429, "BudgetExhausted", `the daily fee budget of ${p} is used up`);
    this.#add(parties, this.#o.maxFee);
    const day = this.#day();
    return (cost) => {
      if (this.#day() === day) this.#add(parties, cost - this.#o.maxFee);
    };
  }

  #add(parties: Iterable<string>, stroops: bigint): void {
    for (const p of parties) this.#spent.set(p, { day: this.#day(), stroops: this.#used(p) + stroops });
  }
  #day(): number {
    return Math.floor(this.#now() / DAY);
  }

  #used(party: string): bigint {
    const s = this.#spent.get(party);
    return s?.day === this.#day() ? s.stroops : 0n;
  }
}
