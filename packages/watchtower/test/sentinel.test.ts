import { type PendingChange, type QueuedPayment, QuantaError, type RescueConfig, type ScheduledRelease, tripwireTag } from "@quantaswitch/sdk";
import { Contract, StrKey, type rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { type Alert, Sentinel, type VaultChain, type VaultState, Watchtower, judge } from "../src/index.ts";
import { Operators } from "../src/operators.ts";
import { SqliteStore } from "../src/store.ts";

const now = { secs: 1_800_000_000n, ledger: 1_000 };
const past = { secs: 0n, ledger: 0 };
const later = { secs: now.secs + 3_600n, ledger: now.ledger + 360 };
const [HAVEN, FRIEND, STRANGER, ME] = ["HAVEN", "FRIEND", "STRANGER", "ME"];

const config = (over: Partial<RescueConfig> = {}): RescueConfig => ({
  phase: 1,
  pq: { alg: 65, pk_hash: new Uint8Array(32) } as unknown as RescueConfig["pq"],
  canaries: [],
  lockdown: { tag: "None" },
  hybrid_until: past,
  classical_epoch: 0,
  owner_epoch: 0,
  haven: HAVEN,
  trusted: [FRIEND],
  helpers: [{ who: ME, can: 3 }],
  freeze: { tier: 0, until: past, liftable: past },
  contested_until: past,
  code: { tag: "Pinned" },
  release_policy: { min_notice_secs: 1_000n, auditors: ["A"], min_auditors: 1, require_rollback_safe: true, max_deny_to_allow: 0 },
  two_keys: false,
  day_secs: 86_400n,
  ...over,
});
/** Three days, as a big payment has to wait. */
const distant = { secs: now.secs + 259_200n, ledger: now.ledger + 25_920 };
const pay = (id: number, to: string, amount: bigint, tier = 1): QueuedPayment => ({
  id: BigInt(id),
  token: "T",
  to,
  amount,
  kind: { tag: "Transfer" },
  tier,
  ready: distant,
  expires: distant,
  confirmed: false,
});
const vault = (over: Partial<VaultState> = {}): VaultState => ({ id: "V", config: config(), queue: [], pending: [], balances: { T: 1_000n }, liveUntil: 10_000_000, ...over });
const haven: PendingChange = { id: 9n, change: { tag: "Haven", values: [STRANGER] }, tier: 2, ready: later, expires: later };
const release = (over: Partial<ScheduledRelease> = {}): ScheduledRelease => ({
  id: 4,
  meta: { version: "3.0.0", rollback_safe: true, deny_to_allow: 0 } as ScheduledRelease["meta"],
  notice_secs: 1_000n,
  activates: later,
  revoked: false,
  ...over,
});
const actions = (v: VaultState) => judge(v, now).flatMap((f) => (f.action ? [f.action] : []));

describe("rules", () => {
  it("says nothing about a quiet account", () => expect(judge(vault(), now)).toEqual([]));

  it("freezes when the Ed25519 key sends over half away, also in pieces", () => {
    expect(actions(vault({ queue: [pay(1, STRANGER, 501n)] }))).toEqual(["freeze"]);
    expect(actions(vault({ queue: [pay(1, STRANGER, 300n), pay(2, "OTHER", 300n)] }))).toEqual(["freeze"]);
  });
  it("only reports smaller payments, known addresses, and the owner's own", () => {
    for (const q of [pay(1, STRANGER, 500n), pay(1, FRIEND, 900n), pay(1, HAVEN, 900n), pay(1, STRANGER, 900n, 2)]) {
      const found = judge(vault({ queue: [q] }), now);
      expect(found.map((f) => [f.key, f.action])).toEqual([["queued:V:1", undefined]]);
      expect(found[0]!.severity).toBe(q.to === STRANGER ? "critical" : "warning");
    }
  });
  it("doesn't spend its weekly freeze on money that can't leave without a second key", () => {
    const careful = config({ two_keys: true });
    const theft = pay(1, STRANGER, 900n);
    const [only, ...none] = judge(vault({ config: careful, queue: [theft] }), now);
    expect(none).toEqual([]);
    expect([only!.severity, only!.action]).toEqual(["critical", undefined]);
    expect(only!.text).toContain("can't leave without one");
    // Someone agreed to it, or it needs nobody to.
    expect(actions(vault({ config: careful, queue: [{ ...theft, confirmed: true }] }))).toEqual(["freeze"]);
    expect(judge(vault({ config: careful, queue: [pay(1, FRIEND, 900n)] }), now)[0]!.text).toContain("leaves at");
  });
  it("writes amounts of XLM the way people do, and leaves other tokens alone", () => {
    const text = (amount: bigint, lumens?: string) => judge(vault({ queue: [pay(1, FRIEND, amount)] }), now, lumens)[0]!.text;
    expect(text(9_000_000_000n, "T")).toContain("a payment of 900 XLM to");
    expect(text(15_000_001n, "T")).toContain("a payment of 1.5000001 XLM to");
    expect(text(5_000_000n, "T")).toContain("a payment of 0.5 XLM to");
    expect(text(7n)).toContain("a payment of 7 units of T to");
  });
  it("freezes on a burst, and on a haven change while money is leaving", () => {
    const burst = [1, 2, 3, 4, 5].map((i) => pay(i, STRANGER, 1n));
    expect(actions(vault({ queue: burst }))).toEqual(["freeze"]);
    expect(actions(vault({ queue: burst.slice(1) }))).toEqual([]);
    expect(actions(vault({ pending: [haven] }))).toEqual([]);
    expect(actions(vault({ pending: [haven], queue: [pay(1, STRANGER, 1n, 2)] }))).toEqual(["freeze"]);
  });
  it("moves the money to safety when a theft is one day from leaving", () => {
    const day = 86_400n;
    const leaving = (secs: bigint, over: Partial<QueuedPayment> = {}) => vault({ queue: [{ ...pay(1, STRANGER, 900n), ready: { secs: now.secs + secs, ledger: 0 }, ...over }] });
    expect(actions(leaving(day + 1n))).toEqual(["freeze"]);
    expect(actions(leaving(day))).toEqual(["freeze", "sweep"]);
    expect(actions(leaving(day, { to: FRIEND }))).toEqual([]);
    expect(actions(leaving(day, { tier: 2 }))).toEqual([]);
    expect(actions({ ...leaving(day), balances: { T: 0n } })).toEqual([]);
    // The first of several counts.
    const two = leaving(day);
    two.queue.push({ ...pay(2, STRANGER, 50n), ready: { secs: now.secs + 3n * day, ledger: 0 } });
    expect(actions(two)).toEqual(["freeze", "sweep"]);
  });
  it("tells an owner how to pay a large sum without an alarm", () => {
    const said = (over: Partial<QueuedPayment>) => judge(vault({ queue: [{ ...pay(1, STRANGER, 900n), ...over }] }), now).some((f) => f.text.includes("start it with your ML-DSA key instead"));
    expect(said({})).toBe(true);
    expect(said({ tier: 2 })).toBe(false);
    expect(said({ to: FRIEND })).toBe(false);
  });
  it("sweeps otherwise only while the account is contested", () => {
    expect(actions(vault({ config: config({ contested_until: later }) }))).toEqual(["sweep"]);
    expect(actions(vault({ config: config({ freeze: { tier: 3, until: later, liftable: later } }) }))).toEqual([]);
  });
  it.each([
    ["is fine", {}, 1, undefined],
    ["has no auditor", {}, 0, /auditors/],
    ["came too fast", { notice_secs: 999n }, 1, /notice/],
    ["was revoked", { revoked: true }, 1, /revoked/],
    ["opens doors", { meta: { version: "x", rollback_safe: true, deny_to_allow: 1 } as ScheduledRelease["meta"] }, 1, /refused before/],
    ["is a one-way street", { meta: { version: "x", rollback_safe: false, deny_to_allow: 0 } as ScheduledRelease["meta"] }, 1, /rolled back/],
  ])("judges a release that %s", (_, over, approvals, why) => {
    const [f] = judge(vault({ release: { next: release(over), approvals } }), now);
    expect(f!.action).toBe(why ? "pin" : undefined);
    if (why) expect(f!.text).toMatch(why);
  });
});

describe("version 3", () => {
  const V = StrKey.encodeContract(new Uint8Array(32).fill(7));
  const [keyHash, secret, other] = [1, 2, 3].map((n) => new Uint8Array(32).fill(n)) as [Uint8Array, Uint8Array, Uint8Array];
  const trap = { id: 4, used: true, keyHash, tag: tripwireTag(V, keyHash, secret) };
  const real = { id: 5, used: true, keyHash, tag: other };

  it("opens a trap once somebody has used it, and only then", async () => {
    const seen = (m: typeof trap, secrets: Uint8Array[]) => judge(vault({ id: V, mandates: [m] }), now, undefined, secrets);
    expect(seen({ ...trap, used: false }, [secret])).toEqual([]);
    expect(seen(trap, [other, secret])).toMatchObject([{ action: "trap", severity: "critical", trap: { mandate: 4, secret } }]);
    // Without the secret it looks like any other key.
    expect(seen(trap, [other])).toMatchObject([{ key: `agent:${V}:4`, severity: "warning" }]);
    expect(seen(real, [secret])[0]!.action).toBeUndefined();

    const { chain, store } = setup(vault({ id: V, mandates: [real, trap] }));
    await new Sentinel(chain, store, { traps: { [V]: [secret] } }).reconcile();
    expect(chain.trap.mock.calls).toEqual([[V, 4, secret]]);
    expect(chain.freeze).not.toHaveBeenCalled();
    expect(store.pendingAlerts().at(-1)!.text).toMatch(/^Sentinel: froze C.* ended all its hot keys\. Reason: .* planted as a trap/);
  });
  it("doesn't waste a freeze on what the shield holds back anyway", () => {
    const theft = pay(1, STRANGER, 900n);
    expect(actions(vault({ knownOnly: true, queue: [theft] }))).toEqual([]);
    expect(actions(vault({ knownOnly: true, queue: [{ ...theft, confirmed: true }] }))).toEqual(["freeze"]);
    // The owner's own payments aren't held, and known addresses aren't strange.
    expect(judge(vault({ knownOnly: true, queue: [{ ...theft, tier: 2 }] }), now)[0]!.text).toContain("leaves at");
    expect(judge(vault({ known: [STRANGER], queue: [theft] }), now)[0]!.severity).toBe("warning");
  });
  it("tells the customers of an exchange apart, and names calls to other contracts", () => {
    const deposit = { ...pay(1, FRIEND, 5n, 2), kind: { tag: "TransferId", values: [77n] } } as QueuedPayment;
    const [d] = judge(vault({ queue: [deposit] }), now);
    expect([d!.severity, d!.text.includes("(customer number 77)")]).toEqual(["critical", true]);
    const calls = { ...pay(1, FRIEND, 5n, 2), kind: { tag: "Execute" } } as QueuedPayment;
    expect(judge(vault({ queue: [calls] }), now)[0]!.text).toContain("calls to other contracts");
  });
  it("reports a tripped breaker until it lets go", () => {
    expect(judge(vault({ breaker: later }), now)[0]!.text).toContain("has frozen itself");
    expect(judge(vault({ breaker: past }), now)).toEqual([]);
  });
});

describe("two operators", () => {
  const key = new Contract(StrKey.encodeContract(new Uint8Array(32).fill(7))).getFootprint();
  type Seen = { at: number; value?: number; changed?: number };
  const op = (s: Seen) =>
    ({
      getLatestLedger: async () => ({ sequence: s.at }),
      getLedgerEntries: async () => ({ latestLedger: s.at, entries: s.value === undefined ? [] : [{ key, val: xdr.ScVal.scvU32(s.value), lastModifiedLedgerSeq: s.changed }] }),
    }) as unknown as rpc.Server;
  const differ = async (a: Seen, b: Seen) => {
    const o = new Operators(["https://a.example/", "https://b.example/"], (url) => op(url.includes("//a") ? a : b));
    await o.pick();
    return (await o.compare([key])).length > 0;
  };
  it("can't both be right about an entry that both have had time to see", async () => {
    expect(await differ({ at: 100, value: 1, changed: 90 }, { at: 101, value: 2, changed: 90 })).toBe(true);
    // The payment isn't there for one of them, though it is older than its last ledger.
    expect(await differ({ at: 100 }, { at: 100, value: 1, changed: 90 })).toBe(true);
    expect(await differ({ at: 98 }, { at: 100, value: 1, changed: 90 })).toBe(true);
  });
  it("may be a few ledgers apart", async () => {
    expect(await differ({ at: 100, value: 1, changed: 90 }, { at: 103, value: 1, changed: 90 })).toBe(false);
    expect(await differ({ at: 100, value: 1, changed: 90 }, { at: 103, value: 2, changed: 102 })).toBe(false);
    expect(await differ({ at: 100 }, { at: 103, value: 2, changed: 102 })).toBe(false);
    // Deleted in the meantime: only the one ahead knows.
    expect(await differ({ at: 103 }, { at: 100, value: 1, changed: 90 })).toBe(false);
  });
});

describe("operators", () => {
  const fake = (at: number | Error) => ({ getLatestLedger: async () => (at instanceof Error ? Promise.reject(at) : { sequence: at }), name: `${at}` }) as unknown as rpc.Server;
  const of = (...at: (number | Error)[]) => new Operators(at.map((_, i) => `https://op${i}.example/`), (url) => fake(at[Number(url[10])]!));
  it("goes with the one that is furthest ahead, and names the others' problems", async () => {
    const o = of(100, new Error("down"), 120);
    expect(await o.pick()).toEqual(["op0.example is 20 ledgers behind", "op1.example doesn't answer"]);
    expect((o.server as unknown as { name: string }).name).toBe("120");
  });
  it("has nothing to say when they agree, and gives up when none answers", async () => {
    expect(await of(100, 101).pick()).toEqual([]);
    await expect(of(new Error("a"), new Error("b")).pick()).rejects.toThrow("no operator answers");
  });
});

function setup(...states: VaultState[]) {
  const chain = {
    helper: ME,
    now: async () => now,
    vaults: async (ids: string[]) => states.filter((s) => ids.includes(s.id)),
    freeze: vi.fn(async (_: string) => "tx"),
    sweep: vi.fn(async (_: string, _t: string[]) => "tx"),
    pin: vi.fn(async (_: string) => "tx"),
    trap: vi.fn(async (_: string, _m: number, _s: Uint8Array) => "tx"),
    extendTtl: vi.fn(async (_: string) => "tx"),
  } satisfies VaultChain;
  const store = new SqliteStore(":memory:");
  for (const s of states) store.addVault(s.id);
  const sentinel = new Sentinel(chain, store, { retryDelayMs: 0 });
  return { chain, store, sentinel, alerts: () => store.pendingAlerts().map((a) => a.text) };
}

describe("actions", () => {
  const drained = (over: Partial<RescueConfig> = {}) => vault({ queue: [pay(1, STRANGER, 900n)], config: config(over) });

  it("acts, and says why", async () => {
    const { chain, sentinel, alerts } = setup(drained());
    await sentinel.reconcile();
    expect(chain.freeze.mock.calls).toEqual([["V"]]);
    expect(alerts().at(-1)).toMatch(/^Sentinel: froze V\. Reason: The Ed25519 key of V is moving over half/);
  });
  it("doesn't use a power it wasn't given", async () => {
    const strangerToIt = drained({ helpers: [{ who: "ANOTHER", can: 7 }] });
    const sweepOnly = { ...drained({ helpers: [{ who: ME, can: 2 }] }), id: "W" };
    const noSweep = { ...vault({ config: config({ contested_until: later, helpers: [{ who: ME, can: 1 }] }) }), id: "X" };
    const { chain, sentinel, alerts } = setup(strangerToIt, sweepOnly, noSweep);
    await sentinel.reconcile();
    expect(chain.freeze).not.toHaveBeenCalled();
    expect(chain.sweep).not.toHaveBeenCalled();
    expect(alerts().length).toBeGreaterThan(2);
  });
  it("doesn't freeze what is frozen already", async () => {
    const { chain, sentinel } = setup(drained({ freeze: { tier: 1, until: later, liftable: later } }));
    await sentinel.reconcile();
    expect(chain.freeze).not.toHaveBeenCalled();
  });
  it("asks once when the contract says no, and then lets it rest", async () => {
    const { chain, sentinel } = setup(drained());
    chain.freeze.mockRejectedValue(new QuantaError("FreezeRateLimited", ""));
    await sentinel.reconcile();
    await sentinel.reconcile();
    expect(chain.freeze).toHaveBeenCalledTimes(1);
  });
  it("retries when the network fails, and goes on with the other accounts", async () => {
    const { chain, sentinel, alerts } = setup(drained(), { ...drained(), id: "W" });
    chain.freeze.mockImplementation(async (id) => (id === "V" ? Promise.reject(new Error("busy")) : "tx"));
    await sentinel.reconcile();
    expect(chain.freeze.mock.calls.flat()).toEqual(["V", "V", "V", "W"]);
    expect(alerts().some((t) => t.startsWith("Could not freeze V"))).toBe(true);
  });
  it("sweeps only tokens there are, and needs a haven", async () => {
    const fight = { contested_until: later };
    const { chain, sentinel } = setup(vault({ config: config(fight), balances: { T: 5n, U: 0n } }), { ...vault({ config: config({ ...fight, haven: undefined }) }), id: "W" });
    await sentinel.reconcile();
    expect(chain.sweep.mock.calls).toEqual([["V", ["T"]]]);
  });
  it("pins for anyone, helper or not", async () => {
    const { chain, sentinel } = setup(vault({ config: config({ helpers: [] }), release: { next: release(), approvals: 0 } }));
    await sentinel.reconcile();
    expect(chain.pin.mock.calls).toEqual([["V"]]);
  });
  it("keeps an account from being archived", async () => {
    const { chain, sentinel } = setup(vault({ liveUntil: 2_000 }));
    await sentinel.reconcile();
    expect(chain.extendTtl.mock.calls).toEqual([["V"]]);
  });
});

it("delivers v1 alerts even when the Sentinel fails, and learns v2 accounts from events", async () => {
  const store = new SqliteStore(":memory:");
  const sent: Alert[] = [];
  store.queueAlert({ key: "k", severity: "warning", text: "v1" });
  const tower = new Watchtower(
    {
      health: async () => ({ oldestLedger: 1, latestLedger: 2 }),
      events: async () => ({ events: [{ kind: "vault_created", account: "V", tx: "t", ledger: 1 }], cursor: "c", scannedTo: 2 }),
      accounts: async () => [],
      tripped: async () => new Set(),
      sync: async () => "",
      extendTtl: async () => "",
      lifetimes: async () => ({}),
    },
    store,
    [async (a) => void sent.push(a)],
    { sentinel: { reconcile: async () => Promise.reject(new Error("rpc down")) } },
  );
  await expect(tower.tick()).rejects.toThrow("rpc down");
  expect(sent.map((a) => a.text)).toEqual(["v1"]);
  expect(store.vaults()).toEqual(["V"]);
});
