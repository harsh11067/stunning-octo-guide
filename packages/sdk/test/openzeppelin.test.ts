import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { Address, Keypair, StrKey, scValToNative, xdr } from "@stellar/stellar-sdk";
import { expect, it } from "vitest";
import { OZ_CONTEXT, PqKey, canaryPolicyParams, numsPoint, ozEd25519, ozMlDsa, ozSign, p256Point, toHex } from "../src/index.ts";

const fill = (n: number) => new Uint8Array(32).fill(n);
const contract = (n: number) => StrKey.encodeContract(fill(n));
const ACCOUNT = contract(1);
const ed = ozEd25519(contract(2), Keypair.fromRawEd25519Seed(fill(4)));
const pq = ozMlDsa(contract(3), PqKey.fromSeed(fill(5)));

/** What OpenZeppelin's account computes. The Rust suite checks the same bytes against its code. */
const digest = (payload: Uint8Array, rules: number[]) => {
  const sym = (s: string) => xdr.ScVal.scvSymbol(s);
  return sha256(
    xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: sym("account"), val: new Address(ACCOUNT).toScVal() }),
      new xdr.ScMapEntry({ key: sym("context_rule_ids"), val: xdr.ScVal.scvVec(rules.map((r) => xdr.ScVal.scvU32(r))) }),
      new xdr.ScMapEntry({ key: sym("signature_payload"), val: xdr.ScVal.scvBytes(payload) }),
    ]).toXdr(),
  );
};
const signatures = (v: xdr.ScVal) => (v as unknown as { map: xdr.ScMapEntry[] }).map.find((e) => scValToNative(e.key) === "signers")!.val as unknown as { map: xdr.ScMapEntry[] };

it("signs the digest that names the account and its rules", async () => {
  const signed = await ozSign(ACCOUNT, [0, 7], [ed, pq])(fill(6));
  const [first, second] = signatures(signed).map.map((e) => scValToNative(e.val) as Uint8Array);
  const d = digest(fill(6), [0, 7]);
  expect(Keypair.fromRawEd25519Seed(fill(4)).verify(d, first!)).toBe(true);
  const key = PqKey.fromSeed(fill(5)).publicKey;
  expect(second!.length).toBe(1952 + 3309);
  expect(toHex(second!.slice(0, 1952))).toBe(toHex(key));
  expect(ml_dsa65.verify(second!.slice(1952), d, key, { context: OZ_CONTEXT })).toBe(true);
  expect(ml_dsa65.verify(second!.slice(1952), digest(fill(6), [0]), key, { context: OZ_CONTEXT })).toBe(false);
});

it("sorts the signers as the host demands, whatever order they come in", async () => {
  const keys = async (s: (typeof ed)[]) => signatures(await ozSign(ACCOUNT, [0], s)(fill(6))).map.map((e) => toHex(e.key.toXdr()));
  const sorted = await keys([ed, pq]);
  expect(await keys([pq, ed])).toEqual(sorted);
  expect(sorted).toEqual([...sorted].sort());
});

it("encodes the policy's parameters", () => {
  const p = { canaries: [contract(8), contract(9)], pq_verifiers: [contract(3)], threshold: 2, pq_threshold: 1 };
  expect(scValToNative(canaryPolicyParams(p))).toEqual(p);
});

it("derives canary keys that depend on every byte of the sentence", () => {
  expect(numsPoint()).toHaveLength(32);
  expect(p256Point()).toHaveLength(65);
  expect(p256Point()[0]).toBe(4);
  expect(toHex(p256Point("a"))).not.toBe(toHex(p256Point("b")));
  expect(toHex(numsPoint("a", "x"))).not.toBe(toHex(numsPoint("a", "y")));
});
