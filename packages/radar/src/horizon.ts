export interface HorizonBalance {
  asset_type: "native" | "credit_alphanum4" | "credit_alphanum12" | "liquidity_pool_shares";
  balance: string;
  asset_code?: string;
  asset_issuer?: string;
  selling_liabilities?: string;
  is_authorized?: boolean;
  liquidity_pool_id?: string;
}

export interface HorizonAccount {
  id: string;
  subentry_count: number;
  num_sponsoring: number;
  num_sponsored: number;
  last_modified_time: string | null;
  thresholds: { low_threshold: number; med_threshold: number; high_threshold: number };
  flags: { auth_required: boolean; auth_clawback_enabled: boolean };
  balances: HorizonBalance[];
  signers: { key: string; type: string; weight: number }[];
  data: Record<string, string>;
}

export class Horizon {
  readonly url: string;
  constructor(url: string) {
    this.url = url.replace(/\/$/, "");
  }

  async #get<T>(path: string): Promise<T | undefined> {
    const res = await fetch(`${this.url}${path}`, { signal: AbortSignal.timeout(15_000) });
    if (res.status === 404) return undefined;
    if (!res.ok) throw new Error(`Horizon answered ${res.status} for ${path}`);
    return (await res.json()) as T;
  }

  account(id: string): Promise<HorizonAccount | undefined> {
    return this.#get(`/accounts/${id}`);
  }

  /** Number of records, capped at 200. */
  async #count(path: string): Promise<number> {
    const page = await this.#get<{ _embedded: { records: unknown[] } }>(`${path}limit=200`);
    return page?._embedded.records.length ?? 0;
  }
  offers(id: string): Promise<number> {
    return this.#count(`/accounts/${id}/offers?`);
  }
  claimable(id: string): Promise<number> {
    return this.#count(`/claimable_balances?claimant=${id}&`);
  }
}
