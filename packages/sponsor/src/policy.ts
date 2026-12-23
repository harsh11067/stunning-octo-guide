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

  /** Returns the parties whose budget the call counts against. */
  async check(call: AuthorizedCall, ip: string): Promise<string[]> {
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
    return [...parties];
  }

  charge(parties: string[], stroops: bigint): void {
    const day = Math.floor(this.#now() / DAY);
    for (const p of parties) this.#spent.set(p, { day, stroops: this.#used(p) + stroops });
  }

  #used(party: string): bigint {
    const s = this.#spent.get(party);
    return s?.day === Math.floor(this.#now() / DAY) ? s.stroops : 0n;
  }
}
