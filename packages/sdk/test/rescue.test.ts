import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { Keypair, Networks, StrKey, scValToNative } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  ANY_RELEASE,
  By,
  type DormancyAccount,
  INCIDENT_ERRORS,
  PqKey,
  type QuantaSwitch,
  RELEASE_ERRORS,
  RESCUE_CONTEXT,
  RESCUE_ERRORS,
  RescueAccount,
  WotsKey,
  dormancyPlan,
  envelopeMessage,
  fromHex,
  guardianCommitment,
  objections,
  reached,
  rescueKey,
  sealWith,
  toHex,
  utf8,
} from "../src/index.ts";

const fill = (n: number, len = 32) => new Uint8Array(len).fill(n);
const C1 = StrKey.encodeContract(fill(1));
const TOKEN = StrKey.encodeContract(fill(2));

describe("v2 signatures", () => {
  const vectors = JSON.parse(readFileSync(new URL("../../../vectors/interop.json", import.meta.url), "utf8"));

  it("agree with the vectors the contract is tested against", () => {
    const pq = ml_dsa65.keygen(fill(65));
    for (const e of vectors.rescue.envelopes) {
      const m = envelopeMessage(fill(0x5a), e.epoch, BigInt(e.expires_at));
      expect(toHex(m)).toBe(e.message);
      expect(ml_dsa65.verify(fromHex(e.signature), m, pq.publicKey, { context: RESCUE_CONTEXT })).toBe(true);
    }
    for (const g of vectors.rescue.guardians) expect(toHex(guardianCommitment({ guardian: g.guardian, salt: fromHex(g.salt) }))).toBe(g.commitment);
  });

  it("change with the payload, the epoch and the expiry", () => {
    const base = toHex(envelopeMessage(fill(1), 1, 1n));
    const others = [envelopeMessage(fill(2), 1, 1n), envelopeMessage(fill(1), 2, 1n), envelopeMessage(fill(1), 1, 2n)];
    expect(new Set([base, ...others.map(toHex)]).size).toBe(4);
    expect(() => envelopeMessage(fill(1, 31), 1, 1n)).toThrow(/32 bytes/);
  });

  it("can't be used on a v1 account, whose context differs", async () => {
    const pq = PqKey.fromSeed(fill(3));
    const m = envelopeMessage(fill(1), 0, 9n);
    const sig = await rescueKey.owner(pq).sign(m);
    const made = (sig as { values: [{ sig: Uint8Array }] }).values[0].sig;
    expect(ml_dsa65.verify(made, m, pq.publicKey, { context: RESCUE_CONTEXT })).toBe(true);
    expect(ml_dsa65.verify(made, m, pq.publicKey, { context: utf8("quantaswitch-v1") })).toBe(false);
  });

  it("carry their epoch and expiry to the contract", async () => {
    const v = await sealWith(rescueKey.classical(Keypair.random()), { epoch: 7, expiresAt: 1_800_000_000n })(fill(1));
    expect(scValToNative(v)).toMatchObject({ epoch: 7, expires_at: 1_800_000_000n, inner: ["Classical", expect.anything()] });
  });

  it("take the epoch of the right key, and time from the ledger", async () => {
    const qs = { server: { getLatestLedger: async () => ({ closeTime: "1000" }) } } as unknown as QuantaSwitch;
    const a = new RescueAccount(qs, C1);
    a.config = async () => ({ classical_epoch: 3, owner_epoch: 8 }) as Awaited<ReturnType<RescueAccount["config"]>>;
    const [ed, pq] = [Keypair.random(), PqKey.random()];
    expect(await a.seal(rescueKey.classical(ed), 100)).toEqual({ epoch: 3, expiresAt: 1_100n });
    expect(await a.seal(rescueKey.session(1, ed), 5)).toEqual({ epoch: 3, expiresAt: 1_005n });
    expect(await a.seal(rescueKey.owner(pq), 100)).toEqual({ epoch: 8, expiresAt: 1_100n });
    expect(await a.seal(rescueKey.both(ed, pq), 100)).toEqual({ epoch: 8, expiresAt: 1_100n });
    expect(await a.seal(rescueKey.breakGlass(WotsKey.fromSeed(fill(1))), 100)).toEqual({ epoch: 0, expiresAt: 1_100n });
  });
});

describe("v2 errors", () => {
  it("have the names of the architecture document", () => {
    expect(RESCUE_ERRORS.get(32)).toBe("UseQueue");
    expect(RESCUE_ERRORS.get(36)).toBe("StaleEpoch");
    expect(RESCUE_ERRORS.get(49)).toBe("Contested");
    expect(RELEASE_ERRORS.size).toBeGreaterThan(5);
    expect(INCIDENT_ERRORS.size).toBeGreaterThan(0);
  });
  it("tell a token's error 10 from the account's", () => {
    const { names } = new RescueAccount({} as QuantaSwitch, C1, [TOKEN]);
    if (typeof names !== "function") throw new Error("unreachable");
    expect(names(10, TOKEN)).toBe("InsufficientBalance");
    expect(names(10, C1)).toBe(RESCUE_ERRORS.get(10));
    expect(names(10)).toBe(RESCUE_ERRORS.get(10));
  });
});

it("a deadline needs both clocks", () => {
  const at = { secs: 100n, ledger: 10 };
  expect(reached(at, { secs: 100n, ledger: 10 })).toBe(true);
  expect(reached(at, { secs: 99n, ledger: 11 })).toBe(false);
  expect(reached(at, { secs: 101n, ledger: 9 })).toBe(false);
});

it("the policy that accepts any release still refuses revoked code", () => {
  const next = { id: 1, meta: { rollback_safe: false, deny_to_allow: 99 }, notice_secs: 0n, activates: { secs: 0n, ledger: 0 }, revoked: false } as unknown as Parameters<typeof objections>[1];
  expect(objections(ANY_RELEASE, next, 0)).toEqual([]);
  expect(objections(ANY_RELEASE, { ...next, revoked: true }, 0)).toHaveLength(1);
});

it("names an authority the way the contract's enum does", () => {
  expect(By.guardians([]).tag).toBe("Guardians");
  expect(By.helper("G").tag).toBe("Helper");
});

describe("dormancy plans", () => {
  const [me, heir, issuer] = [1, 2, 3].map((n) => Keypair.fromRawEd25519Seed(Buffer.from(fill(n))).publicKey()) as [string, string, string];
  const account = (over: Partial<DormancyAccount> = {}): DormancyAccount => ({ id: me, sequence: "41", lastActive: 1_700_000_000, subentries: 0, balances: [{ amount: "100.0000000" }], ...over });
  const plan = (a: DormancyAccount, days = 180) => dormancyPlan(a, days, heir, Networks.TESTNET);

  it("waits for silence and is bound to the next sequence number", () => {
    const { tx } = plan(account());
    expect(tx.sequence).toBe("42");
    expect(tx.minAccountSequenceAge).toBe(180n * 86_400n);
    expect(tx.timeBounds?.maxTime).toBe("0");
  });
  it("leaves the reserve and the fee, and moves the rest", () => {
    const { tx, moves, needs } = plan(account());
    expect(moves).toEqual([{ asset: "XLM", amount: "98.9990000" }]);
    expect(needs).toEqual([]);
    expect(BigInt(tx.fee)).toBe(10_000n);
  });
  it("counts trustlines, sponsorships and open offers", () => {
    const usd = { code: "USDC", issuer };
    const { tx, moves, needs, leaves } = plan(
      account({ subentries: 3, sponsoring: 2, sponsored: 1, balances: [{ asset: usd, amount: "50.5", selling: "0.5" }, { asset: { code: "EMPTY", issuer }, amount: "0.0000000" }, { amount: "10.0" }] }),
    );
    expect(moves).toEqual([
      { asset: "USDC", amount: "50.0000000" },
      { asset: "XLM", amount: "6.9980000" },
    ]);
    expect(needs).toEqual([`USDC:${issuer}`]);
    expect(leaves.join()).toMatch(/3\.0000000 XLM of reserve.*open offers/);
    expect(tx.operations).toHaveLength(2);
  });
  it("refuses an account that was never active, whose plan would work at once", () => {
    expect(() => plan(account({ lastActive: undefined }))).toThrow("NeverActive");
    expect(() => plan(account({ lastActive: 0 }))).toThrow("NeverActive");
  });
  it("refuses what can't work", () => {
    expect(() => plan(account({ balances: [{ amount: "1.0" }] }))).toThrow("NothingToMove");
    expect(() => plan(account(), 0)).toThrow("BadPeriod");
    expect(() => dormancyPlan(account(), 1, me, Networks.TESTNET)).toThrow("BadDestination");
    expect(() => dormancyPlan(account(), 1, C1, Networks.TESTNET)).toThrow("BadDestination");
  });
});
