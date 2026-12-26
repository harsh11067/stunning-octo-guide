import type { Load } from "@quantaswitch/sdk";
import { describe, expect, it, vi } from "vitest";
import { type Alert, type BoatState, Lookout, Watchtower } from "../src/index.ts";
import { SqliteStore } from "../src/store.ts";

const DAY = 17_280;
const NOW = 1_000_000;
const boat = (owner: string, over: Partial<BoatState> = {}): BoatState => ({
  owner,
  haven: `HAVEN-${owner}`,
  alarm: { tag: "Calm" },
  cargo: [{ token: "XLM", amount: 100n }],
  until: NOW + 100 * DAY,
  liveUntil: NOW + 100 * DAY,
  ...over,
});
const TRIPPED = { tag: "CanaryTripped", values: ["C"] } as BoatState["alarm"];

function setup(...boats: BoatState[]) {
  const sea = new Map(boats.map((b) => [b.owner, b]));
  const chain = {
    now: async () => ({ ledger: NOW }),
    boat: vi.fn(async (o: string) => sea.get(o)),
    evacuate: vi.fn(async (o: string, l: Load) => {
      const b = sea.get(o)!;
      sea.set(o, { ...b, cargo: b.cargo.filter((c) => c.token !== l.token) });
      return "tx";
    }),
    keepAlive: vi.fn(async (_: string) => "tx"),
  };
  const store = new SqliteStore(":memory:");
  for (const b of boats) store.addBoat(b.owner);
  return { sea, chain, store, lookout: new Lookout(chain, store, { retryDelayMs: 0 }) };
}
const texts = (s: SqliteStore) => s.pendingAlerts().map((a: Alert) => a.text);

describe("Lookout", () => {
  it("leaves a calm sea alone", async () => {
    const { chain, store, lookout } = setup(boat("A"));
    await lookout.reconcile();
    expect(chain.evacuate).not.toHaveBeenCalled();
    expect(chain.keepAlive).not.toHaveBeenCalled();
    expect(texts(store)).toEqual([]);
  });

  it("carries the money over once, and says where it is and why", async () => {
    const { chain, store, lookout } = setup(boat("A", { alarm: TRIPPED }), boat("B", { alarm: { tag: "Distress" } }), boat("C"));
    await lookout.reconcile();
    await lookout.reconcile();
    expect(chain.evacuate.mock.calls.map((c) => c[0])).toEqual(["A", "B"]);
    expect(texts(store)[0]).toContain("in its haven HAVEN-A, because the canary C tripped");
    expect(texts(store)[1]).toContain("because its crew called distress");
  });

  it("carries over what arrives later, too", async () => {
    const { sea, chain, lookout } = setup(boat("A", { alarm: TRIPPED }));
    await lookout.reconcile();
    sea.set("A", boat("A", { alarm: TRIPPED, cargo: [{ token: "XLM", amount: 7n }] }));
    await lookout.reconcile();
    expect(chain.evacuate).toHaveBeenLastCalledWith("A", { token: "XLM", amount: 7n });
  });

  it("looks again before each new try, and is glad if somebody else was faster", async () => {
    const { sea, chain, store, lookout } = setup(boat("A", { alarm: TRIPPED }));
    chain.evacuate.mockImplementationOnce(async () => {
      sea.set("A", boat("A", { alarm: TRIPPED, cargo: [] }));
      throw new Error("InsufficientBalance");
    });
    await lookout.reconcile();
    expect(chain.evacuate).toHaveBeenCalledTimes(1);
    expect(texts(store)[0]).toContain("Transaction: somebody else did");
  });

  it("saves the others when one can't be read or saved", async () => {
    const { chain, store, lookout } = setup(boat("A", { alarm: TRIPPED }), boat("B", { alarm: TRIPPED }), boat("C", { alarm: TRIPPED }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const read = chain.boat.getMockImplementation()!;
    chain.boat.mockImplementation(async (o) => (o === "A" ? Promise.reject(new Error("RPC")) : read(o)));
    const save = chain.evacuate.getMockImplementation()!;
    chain.evacuate.mockImplementation(async (o, l) => (o === "B" ? Promise.reject(new Error("no trustline")) : save(o, l)));
    await lookout.reconcile();
    expect(texts(store).filter((t) => t.startsWith("Could not evacuate B"))).toHaveLength(1);
    expect(texts(store).some((t) => t.includes("the money of C is in its haven"))).toBe(true);
  });

  it("saves one token when another can't be moved", async () => {
    const { chain, store, lookout } = setup(boat("A", { alarm: TRIPPED, cargo: [{ token: "FROZEN", amount: 1n }, { token: "XLM", amount: 5n }] }));
    const save = chain.evacuate.getMockImplementation()!;
    chain.evacuate.mockImplementation(async (o, l) => (l.token === "FROZEN" ? Promise.reject(new Error("BalanceNotAuthorized")) : save(o, l)));
    await lookout.reconcile();
    expect(texts(store)[0]).toContain("Could not evacuate A");
    expect(texts(store)[1]).toContain("in its haven");
  });

  it("asks the owner to renew in time, and keeps the plan from being archived", async () => {
    const { chain, store, lookout } = setup(boat("A", { until: NOW + 20 * DAY }), boat("B", { until: NOW + 6 * DAY }), boat("C", { until: NOW }), boat("D", { liveUntil: NOW + 24 * DAY }));
    await lookout.reconcile();
    expect(store.pendingAlerts().map((a) => a.severity)).toEqual(["warning", "critical", "critical"]);
    expect(texts(store)[0]).toContain("about 20 days");
    expect(texts(store)[2]).toContain("has run out");
    expect(chain.keepAlive.mock.calls).toEqual([["D"]]);
  });
});

describe("Watchtower with a Lookout", () => {
  it("finds boats by their events, and one broken check doesn't stop the next", async () => {
    const { store } = setup();
    const chain = {
      health: async () => ({ oldestLedger: 1, latestLedger: 9 }),
      events: async () => ({ events: [{ kind: "boarded", account: "G", tx: "t", ledger: 5 }], cursor: "end", scannedTo: 9 }),
      accounts: () => Promise.reject(new Error("the accounts can't be read")),
      tripped: async () => new Set<string>(),
      sync: async () => "",
      extendTtl: async () => "",
      lifetimes: async () => ({}),
    };
    const [lookout, sentinel] = [{ reconcile: vi.fn(async () => {}) }, { reconcile: vi.fn(async () => {}) }];
    const tower = new Watchtower(chain, store, [], { lookout, sentinel });
    await expect(tower.tick()).rejects.toThrow("the accounts can't be read");
    expect(store.boats()).toEqual(["G"]);
    expect(lookout.reconcile).toHaveBeenCalledOnce();
    expect(sentinel.reconcile).toHaveBeenCalledOnce();
  });
});
