import { readFileSync } from "node:fs";
import { Keypair, MuxedAccount, Account, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  DANGERS,
  DANGER,
  PqKey,
  agentKey,
  coSigned,
  commonEnds,
  fromHex,
  lookalike,
  mandateKeyHash,
  plantedMandate,
  realMandate,
  rescueKeys,
  splitMuxed,
  toHex,
  tripwireTag,
  verifierKey,
  witnessMessage,
} from "../src/index.ts";

interface Vectors {
  account: string;
  messages: { digest: string; flags: number; message: string }[];
  agents: { kind: "Ed25519" | "MlDsa"; seed: string; key_hash: string; secret: string; tag: string }[];
  looks: { a: string; b: string; alike: boolean }[];
  requests: { name: string; signed: string }[];
}
// The Rust contract and the Rust verifier read the same file.
const v = JSON.parse(readFileSync(new URL("../../../vectors/witness.json", import.meta.url), "utf8")) as Vectors;
const entry = (i: number) => xdr.SorobanAuthorizationEntry.fromXdr(v.requests[i]!.signed, "base64");

describe("the verifier's word", () => {
  it("is about the digest and the dangers it has seen", () => {
    for (const m of v.messages) expect(toHex(witnessMessage(fromHex(m.digest), m.flags))).toBe(m.message);
    expect(() => witnessMessage(new Uint8Array(31), 0)).toThrow("32 bytes");
  });
  it("names every danger once", () => {
    expect(DANGERS.reduce((a, d) => a | d.flag, 0)).toBe(DANGER.all);
    expect(new Set(DANGERS.map((d) => d.flag)).size).toBe(DANGERS.length);
  });
  it("is accepted for the same request only", async () => {
    // Another signature on the same request is what a verifier returns.
    const same = xdr.SorobanAuthorizationEntry.fromXdr(entry(0).toXdr());
    if (same.credentials.type !== "sorobanCredentialsAddressV2") throw new Error("unexpected credentials");
    const c = same.credentials.addressV2 as { signature: xdr.ScVal; signatureExpirationLedger: number };
    c.signature = xdr.ScVal.scvU32(7);
    const back = await coSigned(entry(0), async () => same.toXdr());
    expect(back.toXdr("base64")).toBe(same.toXdr("base64"));

    for (let i = 1; i < v.requests.length; i++) await expect(coSigned(entry(0), async () => entry(i).toXdr()), v.requests[i]!.name).rejects.toThrow("different request");
    // The same call, valid for longer.
    c.signatureExpirationLedger += 1;
    await expect(coSigned(entry(0), async () => same.toXdr())).rejects.toThrow("different request");
  });
  it("comes from a key that is written as 64 characters", () => {
    expect(verifierKey(` ${"AB".repeat(32)}\n`)).toEqual({ alg: 65, pk_hash: new Uint8Array(32).fill(0xab) });
    for (const bad of ["", "ab", "zz".repeat(32), `0x${"ab".repeat(32)}`]) expect(() => verifierKey(bad)).toThrow("64 hexadecimal");
  });
});

describe("agents and traps", () => {
  const key = (a: Vectors["agents"][number]) => (a.kind === "Ed25519" ? Keypair.fromRawEd25519Seed(Buffer.from(a.seed, "hex")) : PqKey.fromSeed(fromHex(a.seed)));
  const m = { payees: [], calls: [], limits: [{ token: "T", per_day: 5n, each: 1n }], ttl_secs: 60n, purpose: "p" };

  it("have the hashes that the contract computes", () => {
    for (const a of v.agents) {
      const hash = mandateKeyHash(v.account, agentKey(key(a)));
      expect(toHex(hash)).toBe(a.key_hash);
      expect(toHex(tripwireTag(v.account, hash, fromHex(a.secret)))).toBe(a.tag);
    }
  });
  it("look the same from outside", () => {
    const k = key(v.agents[0]!);
    const real = realMandate(v.account, k, m);
    const { params: trap, secret } = plantedMandate(v.account, k, m);
    expect({ ...trap, tag: 0 }).toEqual({ ...real, tag: 0 });
    expect(trap.tag.length).toBe(real.tag.length);
    // Only the secret tells them apart.
    expect(toHex(tripwireTag(v.account, trap.key_hash, secret))).toBe(toHex(trap.tag));
    expect(toHex(tripwireTag(v.account, real.key_hash, secret))).not.toBe(toHex(real.tag));
    expect(toHex(plantedMandate(v.account, k, m).params.tag)).not.toBe(toHex(trap.tag));
  });
});

describe("addresses", () => {
  it("that share both ends are lookalikes, as the verifier sees it too", () => {
    for (const { a, b, alike } of v.looks) expect(lookalike(a, [b]), `${a} ${b}`).toBe(alike ? b : undefined);
    expect(commonEnds("ABCD", "ABXD")).toEqual({ front: 2, back: 1 });
    expect(commonEnds("AAAA", "AAAA")).toEqual({ front: 4, back: 0 });
  });
  it("with a number behind them come apart, and only those", () => {
    const g = Keypair.random().publicKey();
    const m = new MuxedAccount(new Account(g, "0"), "18446744073709551615").accountId();
    expect(splitMuxed(m)).toEqual({ to: g, number: 2n ** 64n - 1n });
    expect(splitMuxed(g)).toBeUndefined();
    // Two customers of one exchange aren't lookalikes of it.
    expect(lookalike(m, [g])).toBeUndefined();
  });
  it("and everything else a check may read have storage keys of their own", () => {
    const g = Keypair.random().publicKey();
    const all = rescueKeys(v.account, { paid: [g], numbers: [[g, 7n]], plans: [3n], mandates: [1] }).map((k) => k.toXdr("base64"));
    expect(new Set(all).size).toBe(6);
    expect(rescueKeys(v.account).map((k) => k.toXdr("base64"))).toEqual(all.slice(0, 2));
  });
});
