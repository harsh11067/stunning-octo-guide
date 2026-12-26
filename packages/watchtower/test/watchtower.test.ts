import { afterEach, describe, expect, it, vi } from "vitest";
import { type AccountState, type Alert, type Chain, type ChainEvent, Watchtower } from "../src/index.ts";
import { SqliteStore } from "../src/store.ts";

const healthy = (id: string, over: Partial<AccountState> = {}): AccountState => ({
  id,
  phase: 1,
  lockdown: "None",
  canaries: ["CANARY"],
  allowances: [],
  liveUntil: 10_000_000,
  ...over,
});

class FakeChain implements Chain {
  oldest = 100;
  latest = 200;
  pages: { events: ChainEvent[]; cursor: string; scannedTo: number }[] = [];
  states: AccountState[] = [];
  trippedSet = new Set<string>();
  started: (number | string)[] = [];
  sync = vi.fn(async (_: string) => "tx");
  extendTtl = vi.fn(async (_: string) => "tx");
  /** Canaries that aren't named here live long. */
  lives: Record<string, number | undefined> = {};
  async lifetimes(ids: string[]) {
    return Object.fromEntries(ids.flatMap((c) => (c in this.lives && this.lives[c] === undefined ? [] : [[c, this.lives[c] ?? 9_999_999]])));
  }
  async health() {
    return { oldestLedger: this.oldest, latestLedger: this.latest };
  }
  async events(from: number | string) {
    this.started.push(from);
    return this.pages.shift() ?? { events: [], cursor: "end", scannedTo: this.latest };
  }
  async accounts(ids: string[]) {
    return this.states.filter((s) => ids.includes(s.id));
  }
  async tripped(c: string[]) {
    return new Set(c.filter((x) => this.trippedSet.has(x)));
  }
}

function setup(states: AccountState[] = []) {
  const chain = new FakeChain();
  chain.states = states;
  const store = new SqliteStore(":memory:");
  for (const s of states) store.addAccount(s.id);
  const alerts: Alert[] = [];
  const sink = vi.fn(async (a: Alert) => void alerts.push(a));
  const tower = new Watchtower(chain, store, [sink], { retryDelayMs: 0, trustedCanaries: ["CANARY"] });
  return { chain, store, alerts, sink, tower };
}
const created = (account: string): ChainEvent => ({ kind: "account_created", account, tx: account, ledger: 150 });

afterEach(() => vi.restoreAllMocks());

describe("ingestion", () => {
  it("reports a gap instead of silently skipping it", async () => {
    const { chain, store, alerts, tower } = setup();
    store.setLastLedger(50);
    await tower.tick();
    expect(alerts[0]!.text).toMatch(/^GAP: events of ledgers 51 to 99/);
    expect(chain.started[0]).toBe(100);
  });

  it("does not stop at empty pages", async () => {
    const { chain, store, tower } = setup();
    chain.pages = [110, 120, 130, 140, 145].map((n) => ({ events: [], cursor: `c${n}`, scannedTo: n }));
    chain.pages.push({ events: [created("A")], cursor: "c200", scannedTo: 200 });
    await tower.ingest();
    expect(store.accounts()).toEqual(["A"]);
    expect(store.lastLedger()).toBe(200);
  });

  it("keeps its place when a page fails, so nothing is skipped", async () => {
    const { chain, store, tower } = setup();
    store.setLastLedger(120);
    chain.events = async () => Promise.reject(new Error("rpc down"));
    await expect(tower.tick()).rejects.toThrow("rpc down");
    expect(store.lastLedger()).toBe(120);
  });

  it("throws rather than looping on a cursor that is stuck", async () => {
    const { chain, tower } = setup();
    chain.events = async () => ({ events: [], cursor: "same", scannedTo: 110 });
    await expect(tower.ingest()).rejects.toThrow(/not advancing/);
  });
});

describe("reconciliation", () => {
  it("finds a recovery from state when its event was missed, and alerts once", async () => {
    const recovery = { newPkHash: "ff", executeAfter: 500 };
    const { alerts, tower } = setup([healthy("A", { recovery })]);
    await tower.tick();
    await tower.tick();
    expect(alerts.map((a) => a.text)).toEqual([expect.stringMatching(/Recovery started on A.*500 \(300 ledgers left\)/)]);
  });

  it("locks down every subscribed account, retrying, even if one keeps failing", async () => {
    const { chain, alerts, tower } = setup([healthy("A"), healthy("B"), healthy("C"), healthy("D", { canaries: [] })]);
    chain.trippedSet.add("CANARY");
    let flaky = 0;
    chain.sync.mockImplementation(async (id) => {
      if (id === "A" || (id === "B" && flaky++ === 0)) throw new Error("busy");
      return "tx";
    });
    await tower.tick();
    expect(chain.sync.mock.calls.map((c) => c[0])).toEqual(["A", "A", "A", "B", "B", "C"]);
    expect(alerts.find((a) => a.key === "canary:CANARY")!.severity).toBe("critical");
    expect(alerts.some((a) => a.text.startsWith("Could not sync A"))).toBe(true);
  });

  it("doesn't claim Ed25519 is broken because of somebody's own canary", async () => {
    const { chain, alerts, tower } = setup([healthy("A", { canaries: ["DEMO"] })]);
    chain.trippedSet.add("DEMO");
    await tower.tick();
    const alert = alerts.find((a) => a.key === "canary:DEMO")!;
    expect(alert.severity).toBe("warning");
    expect(alert.text).toMatch(/may be a simulation/);
    expect(chain.sync).toHaveBeenCalledWith("A");
  });

  it("does nothing to an account that is already locked down", async () => {
    const { chain, alerts, tower } = setup([healthy("A", { lockdown: "CanaryTripped" })]);
    chain.trippedSet.add("CANARY");
    await tower.tick();
    expect(chain.sync).not.toHaveBeenCalled();
    expect(alerts.some((a) => a.key.startsWith("lockdown:A"))).toBe(true);
  });

  it("latches a sunset that has passed and warns before one", async () => {
    const { chain, alerts, tower } = setup([healthy("A", { sunset: 200 }), healthy("B", { sunset: 300 })]);
    await tower.tick();
    expect(chain.sync.mock.calls).toEqual([["A"]]);
    expect(alerts.map((a) => a.key)).toEqual(["sunset:B:300"]);
  });

  it("extends a TTL below the threshold and warns at 80% of an allowance", async () => {
    const allowances = [{ token: "T", perPeriod: 100n, spent: 81n, windowStart: 1 }];
    const { chain, alerts, tower } = setup([healthy("A", { liveUntil: 1_000 }), healthy("B", { allowances })]);
    await tower.tick();
    expect(chain.extendTtl.mock.calls).toEqual([["A"]]);
    expect(alerts.map((a) => a.key)).toEqual(["allowance:B:T:1"]);
  });
});

it("sends an alert again until it is delivered", async () => {
  const { sink, tower } = setup([healthy("A", { recovery: { newPkHash: "ff", executeAfter: 500 } })]);
  vi.spyOn(console, "error").mockImplementation(() => {});
  sink.mockRejectedValueOnce(new Error("telegram is down"));
  await tower.tick();
  await tower.tick();
  await tower.tick();
  expect(sink).toHaveBeenCalledTimes(2);
});

it("keeps the canaries alive too, and says so when one is gone", async () => {
  const store = new SqliteStore(":memory:");
  const chain = new FakeChain();
  const tower = new Watchtower(chain, store, [], { trustedCanaries: ["LONG", "SHORT", "GONE"], retryDelayMs: 0 });
  chain.lives = { SHORT: 300, GONE: undefined };
  await tower.reconcile();
  expect(chain.extendTtl.mock.calls).toEqual([["SHORT"]]);
  const alerts = store.pendingAlerts();
  expect(alerts.map((a) => a.text)).toEqual([expect.stringContaining("Canary GONE can't be found on chain")]);
  await tower.reconcile();
  expect(store.pendingAlerts()).toHaveLength(alerts.length);
});
