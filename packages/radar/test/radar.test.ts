import { Asset, Keypair, Networks, StrKey } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { type HorizonAccount, buildPlan, classicVerdict, decodeAddress, fromStroops, quantaVerdict, toStroops } from "../src/index.ts";

const raw = new Uint8Array(32).fill(7);
const G = StrKey.encodeEd25519PublicKey(raw);
const C = StrKey.encodeContract(raw);
const ISSUER = Keypair.random().publicKey();
const withId = (id: number) => Uint8Array.from([...raw, 0, 0, 0, 0, 0, 0, 0, id]);

const account = (over: Partial<HorizonAccount> = {}): HorizonAccount => ({
  id: G,
  subentry_count: 0,
  num_sponsoring: 0,
  num_sponsored: 0,
  last_modified_time: null,
  thresholds: { low_threshold: 0, med_threshold: 0, high_threshold: 0 },
  flags: { auth_required: false, auth_clawback_enabled: false },
  balances: [{ asset_type: "native", balance: "100.0000000" }],
  signers: [{ key: G, type: "ed25519_public_key", weight: 1 }],
  data: {},
  ...over,
});
const facts = (a: HorizonAccount, over = {}) => ({ account: a, offers: 0, claimable: 0, assets: {}, ...over });
const usd = { asset_type: "credit_alphanum4" as const, asset_code: "USD", asset_issuer: ISSUER, balance: "5.0000000" };

describe("addresses", () => {
  it("decodes all four kinds and unwraps muxed ones", () => {
    const publicKey = "07".repeat(32);
    expect(decodeAddress(` ${G}\n`)).toEqual({ kind: "G", account: G, publicKey });
    expect(decodeAddress(StrKey.encodeMed25519PublicKey(withId(9)))).toEqual({ kind: "M", account: G, publicKey });
    expect(decodeAddress(C)).toEqual({ kind: "C", contract: C });
    expect(decodeAddress(StrKey.encodeMuxedContract(withId(9)))).toEqual({ kind: "W", contract: C });
  });
  it("rejects typos and secret keys", () => {
    expect(() => decodeAddress(`${G.slice(0, -1)}${G.endsWith("A") ? "B" : "A"}`)).toThrow();
    expect(() => decodeAddress(Keypair.random().secret())).toThrow();
  });
});

describe("verdicts", () => {
  it("calls an ordinary account exposed", () => {
    expect(classicVerdict(account()).verdict).toBe("EXPOSED");
  });
  it("counts signer weight against the payment threshold", () => {
    const signers = [
      { key: G, type: "ed25519_public_key", weight: 1 },
      { key: "X", type: "sha256_hash", weight: 5 },
    ];
    const thresholds = { low_threshold: 0, med_threshold: 2, high_threshold: 2 };
    expect(classicVerdict(account({ signers, thresholds })).verdict).toBe("NO_ED25519_SIGNER");
    signers[0]!.weight = 0;
    expect(classicVerdict(account({ signers })).verdict).toBe("NO_ED25519_SIGNER");
  });
  it("never calls an unarmed quanta-account safe, not even in lockdown", () => {
    expect(quantaVerdict(0, "Sunset").verdict).toBe("NOT_ARMED");
    expect(quantaVerdict(1, "None").verdict).toBe("PARTLY_PROTECTED");
    expect(quantaVerdict(1, "CanaryTripped").verdict).toBe("PROTECTED");
    expect(quantaVerdict(3, "None").verdict).toBe("PROTECTED");
  });
});

describe("planner", () => {
  const plan = (a: HorizonAccount, over = {}) => buildPlan(facts(a, over), C, Networks.TESTNET);

  it("converts amounts exactly", () => {
    expect(toStroops("922337203685.4775807")).toBe(9223372036854775807n);
    expect(toStroops("0.0000001")).toBe(1n);
    expect(fromStroops(10_000_001n)).toBe("1.0000001");
  });
  it("leaves reserves, locked XLM and a fee buffer behind", () => {
    const a = account({ subentry_count: 3, balances: [{ asset_type: "native", balance: "100.0000000", selling_liabilities: "10.0000000" }] });
    expect(plan(a).steps).toMatchObject([{ kind: "transfer", asset: "XLM", amount: toStroops("86.5") }]);
    expect(plan(a).leftover.xlm).toBe("3.5000000");
  });
  it("never plans a transfer of nothing", () => {
    expect(plan(account({ balances: [{ asset_type: "native", balance: "1.5000000" }] })).steps).toEqual([]);
  });
  it("deploys a missing token contract first and moves XLM last", () => {
    const a = account({ balances: [{ asset_type: "native", balance: "100.0000000" }, usd] });
    const p = plan(a, { assets: { [`USD:${ISSUER}`]: { sacDeployed: false, authRequired: false } } });
    expect(p.steps.map((s) => s.kind)).toEqual(["deploy_sac", "transfer", "transfer"]);
    expect(p.steps[1]).toMatchObject({ asset: `USD:${ISSUER}`, token: new Asset("USD", ISSUER).contractId(Networks.TESTNET) });
    expect(p.steps[2]).toMatchObject({ asset: "XLM", amount: toStroops("97") });
  });
  it("flags what can't be automated before anything moves", () => {
    const a = account({
      num_sponsoring: 1,
      data: { k: "v" },
      balances: [
        { asset_type: "native", balance: "100.0000000" },
        { asset_type: "liquidity_pool_shares", balance: "1.0000000", liquidity_pool_id: "abc" },
        usd,
        { ...usd, asset_code: "ICE", is_authorized: false },
      ],
    });
    const assets = { [`USD:${ISSUER}`]: { sacDeployed: true, authRequired: true } };
    const { steps } = plan(a, { offers: 2, claimable: 1, assets });
    const manual = steps.filter((s) => s.kind === "manual").map((s) => s.text);
    for (const word of ["offer", "claimable", "data entries", "sponsors", "liquidity pool", "must authorize", "frozen"])
      expect(manual.some((t) => t.includes(word)), word).toBe(true);
    expect(steps.findLastIndex((s) => s.kind === "manual")).toBe(manual.length - 1);
    expect(steps.some((s) => s.kind === "transfer" && s.asset.startsWith("ICE"))).toBe(false);
  });
});
