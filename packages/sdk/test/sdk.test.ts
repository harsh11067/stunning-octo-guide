import { readFileSync } from "node:fs";
import { Address, Keypair, Networks, StrKey, authorizeEntry, scValToNative, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_ERRORS,
  CANARY_ERRORS,
  type PqAlg,
  PqKey,
  WotsKey,
  authorizer,
  explain,
  parseError,
  popMessage,
  toHex,
  transferArgs,
  wotsDigits,
} from "../src/index.ts";

const fill = (n: number, len = 32) => new Uint8Array(len).fill(n);
const C1 = StrKey.encodeContract(fill(1));
const C2 = StrKey.encodeContract(fill(2));

function entry(contract: string, fn: string, args: xdr.ScVal[], v2 = false) {
  const cred = new xdr.SorobanAddressCredentials({
    address: Address.fromString(C1).toScAddress(),
    nonce: 5n,
    signatureExpirationLedger: 0,
    signature: xdr.ScVal.scvVoid(),
  });
  return new xdr.SorobanAuthorizationEntry({
    credentials: v2
      ? xdr.SorobanCredentials.sorobanCredentialsAddressV2(cred)
      : xdr.SorobanCredentials.sorobanCredentialsAddress(cred),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({
      function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: Address.fromString(contract).toScAddress(),
          functionName: fn,
          args,
        }),
      ),
      subInvocations: [],
    }),
  });
}

describe("ML-DSA keys", () => {
  it.each([
    [44, 1312, 2420],
    [65, 1952, 3309],
    [87, 2592, 4627],
  ] as [PqAlg, number, number][])("ML-DSA-%i has FIPS 204 sizes and is seed-stable", (alg, pk, sig) => {
    const a = PqKey.fromSeed(fill(3), alg);
    expect(a.publicKey.length).toBe(pk);
    expect(a.sign(fill(1), fill(2, 4)).sig.length).toBe(sig);
    expect(PqKey.fromSeed(fill(3), alg).publicKey).toEqual(a.publicKey);
  });
  it("derives a stable, algorithm-specific key from a passkey PRF", () => {
    const a = PqKey.fromPasskeyPrf(fill(8));
    expect(PqKey.fromPasskeyPrf(fill(8)).publicKey).toEqual(a.publicKey);
    expect(PqKey.fromPasskeyPrf(fill(9)).publicKey).not.toEqual(a.publicKey);
    expect(() => PqKey.fromPasskeyPrf(fill(8, 16))).toThrow();
  });
  it("binds a proof of possession to account, network and algorithm", () => {
    const key = PqKey.fromSeed(fill(3));
    const base = toHex(popMessage(C1, Networks.TESTNET, key.ref));
    expect(toHex(popMessage(C2, Networks.TESTNET, key.ref))).not.toBe(base);
    expect(toHex(popMessage(C1, Networks.PUBLIC, key.ref))).not.toBe(base);
    expect(toHex(popMessage(C1, Networks.TESTNET, { ...key.ref, alg: 87 }))).not.toBe(base);
  });
});

describe("break-glass key", () => {
  it("refuses to sign a second message but repeats the first", () => {
    const k = WotsKey.fromSeed(fill(1));
    const first = k.sign(fill(7));
    expect(k.sign(fill(7))).toEqual(first);
    expect(() => k.sign(fill(8))).toThrow(/already signed/);
  });
  it("has the right checksum at the extremes", () => {
    expect(wotsDigits(fill(0)).slice(64)).toEqual([3, 12, 0]); // 960
    expect(wotsDigits(fill(0xff)).slice(64)).toEqual([0, 0, 0]);
  });
});

describe("errors", () => {
  it("knows every contract error", () => {
    expect(ACCOUNT_ERRORS.size).toBe(31);
    expect(ACCOUNT_ERRORS.get(3)).toBe("InsufficientSignature");
    expect(CANARY_ERRORS.get(1)).toBe("AlreadyTripped");
  });
  it("keeps the message when nothing is recognised", () => {
    expect(parseError("boom", []).code).toBe("Unknown");
    expect(parseError("boom", []).message).toBe("boom");
  });
});

describe("authorization entries", () => {
  it("reads both credential versions and never skips an unknown one", () => {
    const args = transferArgs(C1, C2, 5n);
    expect(authorizer(entry(C2, "transfer", args))).toBe(C1);
    expect(authorizer(entry(C2, "transfer", args, true))).toBe(C1);
    const odd = { credentials: { type: "somethingNew" } } as unknown as xdr.SorobanAuthorizationEntry;
    expect(() => authorizer(odd)).toThrow(/unsupported/);
  });
  it("signs different payloads for V1 and V2", async () => {
    const payloads: string[] = [];
    for (const v2 of [false, true])
      await authorizeEntry(
        entry(C2, "transfer", transferArgs(C1, C2, 5n), v2),
        async (_, p) => {
          payloads.push(toHex(p));
          return { signatureScVal: xdr.ScVal.scvVoid() };
        },
        100,
        Networks.TESTNET,
      );
    expect(new Set(payloads).size).toBe(2);
  });
  it("encodes amounts above 64 bits", () => {
    const n = (1n << 100n) + 12345n;
    expect(scValToNative(transferArgs(C1, C2, n)[2]!)).toBe(n);
  });
  it("explains a transfer and flags account changes", () => {
    const [pay] = explain(entry(C2, "transfer", transferArgs(C1, Keypair.random().publicKey(), 5n)));
    expect(pay).toMatchObject({ admin: false, fn: "transfer", depth: 0 });
    expect(pay!.text).toMatch(/^send 5 units/);
    const [adm] = explain(entry(C1, "transfer", transferArgs(C1, C2, 5n)));
    expect(adm).toMatchObject({ admin: true });
    expect(adm!.text).toMatch(/^CHANGE THIS ACCOUNT/);
  });
});

describe("vectors", () => {
  it("vectors/interop.json is what this SDK produces", () => {
    const v = JSON.parse(readFileSync(new URL("../../../vectors/interop.json", import.meta.url), "utf8"));
    for (const c of v.wots) {
      const k = WotsKey.fromSeed(Uint8Array.from(Buffer.from(c.seed, "hex")));
      expect(toHex(k.root)).toBe(c.root);
      expect(toHex(k.sign(Uint8Array.from(Buffer.from(c.message, "hex"))).chains)).toBe(c.chains);
    }
    for (const c of v.mldsa) expect(toHex(PqKey.fromSeed(fill(c.alg), c.alg).publicKey)).toBe(c.public_key);
  });
});
