import { rpc, type xdr } from "@stellar/stellar-sdk";

/** Ledgers an operator may lag behind the others: about a minute. */
const LAG = 12;

/**
 * Several network operators behind one server object. A watchtower that asks
 * only one is blind when that one is down, or shows it an old chain. `pick`
 * goes with the one that is furthest ahead.
 */
export class Operators {
  readonly server: rpc.Server;
  readonly #all: { url: string; server: rpc.Server }[];
  #now: rpc.Server;

  constructor(urls: string[], make = (url: string) => new rpc.Server(url)) {
    if (urls.length === 0) throw new Error("a watchtower needs an operator");
    this.#all = urls.map((url) => ({ url, server: make(url) }));
    this.#now = this.#all[0]!.server;
    this.server = new Proxy(this.#now, {
      get: (_, name) => {
        const v = Reflect.get(this.#now, name, this.#now) as unknown;
        return typeof v === "function" ? v.bind(this.#now) : v;
      },
    });
  }

  /** What is wrong with whom. Throws if nobody answers. */
  async pick(): Promise<string[]> {
    const seen = await Promise.allSettled(this.#all.map((o) => o.server.getLatestLedger()));
    const at = seen.map((s) => (s.status === "fulfilled" ? s.value.sequence : 0));
    const best = Math.max(...at);
    if (best === 0) throw new Error("no operator answers");
    this.#now = this.#all[at.indexOf(best)]!.server;
    return this.#all.flatMap(({ url }, i) => {
      const host = new URL(url).host;
      if (at[i] === 0) return [`${host} doesn't answer`];
      return best - at[i]! > LAG ? [`${host} is ${best - at[i]!} ledgers behind`] : [];
    });
  }

  /**
   * Asks a second operator for the same entries, and names those about which
   * the two can't both be right. An operator that hides a thief's payment would
   * otherwise look like a quiet day. One that is merely a few ledgers behind
   * isn't lying, so only what both should have seen by now counts.
   */
  async compare(keys: xdr.LedgerKey[]): Promise<string[]> {
    const now = this.#all.find((o) => o.server === this.#now)!;
    const out = new Set<string>();
    for (const other of this.#all.filter((o) => o !== now)) {
      for (let i = 0; i < keys.length; i += BATCH) {
        const batch = keys.slice(i, i + BATCH);
        const [a, b] = await Promise.all([now, other].map((o) => view(o.server, batch))).catch(() => []);
        if (!a || !b) break; // `pick` reports who doesn't answer
        for (const k of new Set([...a.entries.keys(), ...b.entries.keys()]))
          if (contradict(a, b, k)) out.add(`${new URL(now.url).host} and ${new URL(other.url).host} show different data for the same account`);
      }
    }
    return [...out];
  }
}

const BATCH = 200;
interface View {
  at: number;
  entries: Map<string, { value: string; changed: number }>;
}
async function view(server: rpc.Server, keys: xdr.LedgerKey[]): Promise<View> {
  const { entries, latestLedger } = await server.getLedgerEntries(...keys);
  return { at: latestLedger, entries: new Map(entries.map((e) => [e.key.toXdr("base64"), { value: e.val.toXdr("base64"), changed: e.lastModifiedLedgerSeq ?? 0 }])) };
}
function contradict(a: View, b: View, key: string): boolean {
  const [x, y] = [a.entries.get(key), b.entries.get(key)];
  if (x && y) return x.value !== y.value && x.changed <= b.at && y.changed <= a.at;
  // Whoever is ahead may have seen it deleted. Whoever is behind can't have.
  const [has, hasNot] = x ? [x, b] : [y!, a];
  return has.changed <= hasNot.at && hasNot.at <= (x ? a.at : b.at);
}
