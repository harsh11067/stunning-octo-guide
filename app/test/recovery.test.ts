import { type AuthorizedCall, PqKey, specs } from "@quantaswitch/sdk";
import { Address, Contract, StrKey, xdr } from "@stellar/stellar-sdk";
import { expect, test, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {}, removeItem: () => {} });
const { decode, encode, merge } = await import("../src/lib/recovery.ts");

const id = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const [LOST, G1, G2] = [id(1), id(2), id(3)];
const key = PqKey.fromSeed(new Uint8Array(32).fill(9));
const args = (approvers = [G1, G2], sheet?: Uint8Array) =>
  specs.account.funcArgsToScVals("recovery_initiate", { new_pq: key.ref, new_breakglass_root: sheet, pop: { pk: new Uint8Array(4), sig: new Uint8Array(4) }, approvers });

const invoke = (contract: string, fn: string, a: xdr.ScVal[]) =>
  new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: fn, args: a });
interface Fake {
  contract?: string;
  fn?: string;
  a?: xdr.ScVal[];
  signature?: xdr.ScVal;
  sub?: xdr.SorobanAuthorizedInvocation[];
}
const entry = (who: string, { contract = LOST, fn = "recovery_initiate", a = args(), signature = xdr.ScVal.scvVoid(), sub = [] }: Fake = {}) =>
  new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({ address: Address.fromString(who).toScAddress(), nonce: 1n, signatureExpirationLedger: 0, signature })),
    rootInvocation: new xdr.SorobanAuthorizedInvocation({ function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(invoke(contract, fn, a)), subInvocations: sub }),
  });
const func = (contract = LOST, fn = "recovery_initiate", a = args()) => xdr.HostFunction.hostFunctionTypeInvokeContract(invoke(contract, fn, a));
const call = (...auth: xdr.SorobanAuthorizationEntry[]): AuthorizedCall => ({ func: func(), auth });
const signed = { signature: xdr.ScVal.scvU32(1) };

test("a request survives the trip, line breaks included, and shows what it asks for", () => {
  const code = encode(call(entry(G1), entry(G2)));
  const r = decode(` ${code.replace(/(.{70})/g, "$1\n")} `);
  expect(r).toMatchObject({ kind: "recovery_initiate", account: LOST, guardians: [{ id: G1, signed: false }, { id: G2, signed: false }] });
  expect(r.newKey).toBe(Buffer.from(key.ref.pk_hash).toString("hex"));
  expect(encode(r.call)).toBe(code);
});

test("signatures from two guardians come together, in either order", () => {
  const blank = decode(encode(call(entry(G1), entry(G2))));
  const one = decode(encode(call(entry(G1, signed), entry(G2))));
  const two = decode(encode(call(entry(G1), entry(G2, signed))));
  for (const r of [merge(merge(blank, one), two), merge(merge(blank, two), one)]) expect(r.guardians.every((g) => g.signed)).toBe(true);
  expect(merge(one, blank).guardians[0]!.signed).toBe(true);
});

test("a code that would make a guardian sign anything else is refused", () => {
  const other = "Don't sign it";
  const drain = new Contract(G1).call("transfer").body;
  expect(drain.type).toBe("invokeHostFunction");
  const cases: [AuthorizedCall, string][] = [
    [call(entry(G1, { contract: G1, fn: "rotate_pq" })), other],
    [call(entry(G1, { contract: id(7) })), other],
    // The same function with other arguments than the ones on display.
    [call(entry(G1, { a: args([G1]) })), other],
    [call(entry(G1, { sub: [entry(G1).rootInvocation] })), other],
    [{ func: func(LOST, "rotate_pq"), auth: [entry(G1)] }, "doesn't ask for a recovery"],
    [call(entry(G1), entry(G1)), "twice"],
    [call(), "no guardians"],
  ];
  for (const [c, why] of cases) expect(() => decode(encode(c))).toThrow(why);
});

test("a recovery sheet slipped into an honest request is refused", () => {
  const a = args([G1], new Uint8Array(32).fill(6));
  expect(() => decode(encode({ func: func(LOST, "recovery_initiate", a), auth: [entry(G1, { a })] }))).toThrow("new recovery sheet");
});

test("torn or foreign codes are refused", () => {
  const code = encode(call(entry(G1)));
  for (const bad of ["", "hello", code.slice(0, -9), code.slice(3), `${code.slice(0, 40)}*${code.slice(41)}`]) expect(() => decode(bad), bad.slice(0, 20)).toThrow("not a complete request code");
  const a = decode(code);
  const b = decode(encode({ func: func(LOST, "guardian_panic", []), auth: [entry(G1, { fn: "guardian_panic", a: [] })] }));
  expect(b.newKey).toBeUndefined();
  expect(() => merge(a, b)).toThrow("different request");
});
