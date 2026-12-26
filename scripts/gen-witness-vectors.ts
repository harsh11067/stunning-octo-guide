/**
 * Writes vectors/witness.json: requests as the app would hand them to the
 * verifier, with what each of them does. `qs-verify`, the contract's tests and
 * the SDK's tests read it, and have to agree.
 */
import { writeFileSync } from "node:fs";
import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { Address, Keypair, Networks, StrKey, authorizeEntry, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  ANY_RELEASE, By, type Change, DANGER, type PlanCall, PqKey, RESCUE_CONTEXT, WITNESS_CONTEXT, agentKey, call, envelopeMessage, leastIn, lookalike,
  mandateKeyHash, mostOut, realMandate, specs, toHex, transferArgs, tripwireTag, witnessMessage, FULL_SHIELD,
} from "../packages/sdk/src/index.ts";

const fill = (n: number, len = 32) => new Uint8Array(len).fill(n);
const b64 = (e: { toXdr(): Uint8Array }) => Buffer.from(e.toXdr()).toString("base64");
const C = (n: number) => StrKey.encodeContract(fill(n));
const G = (n: number) => StrKey.encodeEd25519PublicKey(fill(n));

const account = C(9);
const [token, market, haven, unknownToken] = [C(20), C(21), C(22), C(23)];
const [friend, stranger, exchange] = [G(30), G(31), G(32)];
const muxed = StrKey.encodeMed25519PublicKey(new Uint8Array([...fill(32), 0, 0, 0, 0, 0, 0, 0x30, 0x39]));
const owner = ml_dsa65.keygen(fill(65));
const verifier = ml_dsa65.keygen(fill(77));
const EPOCH = 3;
const EXPIRES = 1_800_000_060n;

const signature = specs.rescue.getFunc("__check_auth").inputs[1]!.type;
const pq = (keys: { publicKey: Uint8Array; secretKey: Uint8Array }, m: Uint8Array, context: Uint8Array) => ({
  pk: keys.publicKey,
  sig: ml_dsa65.sign(m, keys.secretKey, { context, extraEntropy: false }),
});

const fn = (contract: string, func: string, args: xdr.ScVal[], below: xdr.SorobanAuthorizedInvocation[] = []) =>
  new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(contract).toScAddress(), functionName: func, args }),
    ),
    subInvocations: below,
  });
const own = (func: string, args: object) => fn(account, func, specs.rescue.funcArgsToScVals(func, args));
const propose = (change: Change) => own("propose", { by: By.owner, change });
const swap = (sell: string, buy: string, amount: bigint): PlanCall =>
  call(market, "swap", [Address.fromString(account).toScVal(), Address.fromString(sell).toScVal(), Address.fromString(buy).toScVal(), nativeToScVal(amount, { type: "i128" })], [call(sell, "transfer", transferArgs(account, market, amount))]);

const { newPayee, large, approve, calls, settings, code, all } = DANGER;
const requests: [string, xdr.SorobanAuthorizedInvocation, number, string[]][] = [
  ["pay a friend", fn(token, "transfer", transferArgs(account, friend, 125_000_000n)), 0, ["PAY 12.5 XLM"]],
  ["pay a stranger", fn(token, "transfer", transferArgs(account, stranger, 10_000_000n)), newPayee, ["PAY 1 XLM", stranger]],
  ["pay in an unknown token", fn(unknownToken, "transfer", transferArgs(account, friend, 5n)), 0, ["5 units of the unknown token"]],
  ["pay an exchange deposit", fn(token, "transfer", [Address.fromString(account).toScVal(), xdr.ScVal.scvAddress(Address.fromString(muxed).toScAddress()), transferArgs(account, friend, 7n)[2]!]), newPayee, [muxed]],
  ["approve", fn(token, "approve", [...transferArgs(account, stranger, 10_000_000n), xdr.ScVal.scvU32(7_000_000)]), approve, ["ALLOW", stranger]],
  ["burn", fn(token, "burn", [Address.fromString(account).toScVal(), transferArgs(account, friend, 10_000_000n)[2]!]), calls, ["DESTROY 1 XLM"]],
  ["somebody else's money", fn(token, "transfer", transferArgs(friend, stranger, 1n)), calls, ["CALL transfer"]],
  ["a contract nobody knows", fn(market, "claim_airdrop", [Address.fromString(account).toScVal()]), calls, ["CALL claim_airdrop", "Nobody can tell"]],
  ["a call with a surprise below", fn(market, "claim_airdrop", [], [fn(token, "transfer", transferArgs(account, stranger, 90_000_000_000n))]), calls | newPayee, ["CALL claim_airdrop", "PAY 9,000 XLM"]],
  ["queue for a friend", own("queue_transfer", { by: By.owner, token, to: friend, amount: 990_000_000n }), large, ["QUEUE A PAYMENT of 99 XLM"]],
  ["queue for a stranger", own("queue_transfer", { by: By.owner, token, to: stranger, amount: 990_000_000n }), large | newPayee, [stranger]],
  ["queue an exchange deposit", own("queue_transfer_id", { by: By.owner, token, to: exchange, number: 12_345n, amount: 10n }), large | newPayee, [muxed, "customer 12345"]],
  ["queue an allowance", own("queue_approve", { by: By.owner, token, spender: market, amount: 10n, until_ledger: 7_000_000 }), large | approve, ["QUEUE AN ALLOWANCE"]],
  ["agree to a payment", own("confirm", { by: By.owner, id: 4n }), large | newPayee, ["AGREE to payment 4", stranger]],
  ["swap", own("execute", { calls: [swap(token, unknownToken, 100_000_000n)], bounds: [mostOut(token, 100_000_000n), leastIn(unknownToken, 5n)] }), calls, ["at most 10 XLM may leave", "at least 5 units", "may move 10 XLM"]],
  ["swap later", own("queue_execute", { calls: [swap(token, unknownToken, 1n)], bounds: [] }), calls | large | newPayee, ["LATER"]],
  ["trust", propose({ tag: "Trust", values: [stranger] }), settings, ["TRUST", stranger]],
  ["move the haven", propose({ tag: "Haven", values: [stranger] }), settings, ["MOVE THE HAVEN"]],
  ["drop the shield", propose({ tag: "Shield", values: [{ ...FULL_SHIELD, known_only: false }] }), settings, ["CHANGE THE SHIELD", "known_only: no"]],
  ["give an agent a key", propose({ tag: "Mandate", values: [{ ...realMandate(account, Keypair.fromRawEd25519Seed(fill(5)), { purpose: "news", payees: [friend], calls: [], limits: [{ token, per_day: 50_000_000n, each: 1_000_000n }], ttl_secs: 86_400n }), tag: fill(6) }] }), settings, ["GIVE A KEY", "0.1 XLM at a time", "5 XLM a day"]],
  ["follow releases", propose({ tag: "Follow", values: [1] }), settings | code, ["CHANGE THE PROGRAM"]],
  ["release rules", propose({ tag: "ReleasePolicy", values: [ANY_RELEASE] }), settings | code, ["CHANGE THE PROGRAM"]],
  ["a new owner", own("propose_key", { by: By.owner, key: PqKey.fromSeed(fill(1)).ref, pop: { pk: fill(1, 8), sig: fill(2, 8) } }), settings, ["CHANGE THE OWNER'S KEY"]],
  ["freeze", own("freeze", { by: By.owner }), 0, ["PROTECT: freeze"]],
  ["stop", own("stop", { by: By.owner }), 0, ["PROTECT: stop"]],
  ["finish the migration", own("finalize_migration", {}), settings, ["CHANGE THIS ACCOUNT: finalize_migration"]],
  ["nonsense in a known place", fn(account, "queue_transfer", [xdr.ScVal.scvVoid()]), all, ["queue_transfer"]],
];

const out = [];
for (const [name, rootInvocation, flags, says] of requests) {
  const until = 7_000_000;
  const unsigned = new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsAddressV2(
      new xdr.SorobanAddressCredentials({ address: Address.fromString(account).toScAddress(), nonce: BigInt(out.length) - 7n, signatureExpirationLedger: until, signature: xdr.ScVal.scvVoid() }),
    ),
    rootInvocation,
  });
  let payload = new Uint8Array();
  const seal = (inner: (digest: Uint8Array) => unknown) =>
    authorizeEntry(unsigned, async (_, p) => {
      payload = new Uint8Array(p);
      const digest = envelopeMessage(payload, EPOCH, EXPIRES);
      return { signatureScVal: specs.rescue.nativeToScVal({ epoch: EPOCH, expires_at: EXPIRES, inner: inner(digest) }, signature) };
    }, until, Networks.TESTNET);
  const first = (d: Uint8Array) => ({ tag: "Pq", values: [pq(owner, d, RESCUE_CONTEXT)] });
  const signed = await seal(first);
  const witnessed = await seal((d) => ({ tag: "Witnessed", values: [[first(d)], { flags, sig: pq(verifier, witnessMessage(d, flags), WITNESS_CONTEXT) }] }));
  out.push({ name, flags, says, payload: toHex(payload), signed: b64(signed), witnessed: toHex(sha256(witnessed.toXdr())) });
}

const secret = fill(0x33);
const agents = [Keypair.fromRawEd25519Seed(fill(5)), PqKey.fromSeed(fill(6))].map((k) => {
  const key_hash = mandateKeyHash(account, agentKey(k));
  return { kind: agentKey(k).tag, seed: toHex(fill(k instanceof PqKey ? 6 : 5)), key_hash: toHex(key_hash), secret: toHex(secret), tag: toHex(tripwireTag(account, key_hash, secret)) };
});

const near = (a: string, front: number, back: number) => a.slice(0, front) + (a[front] === "A" ? "B" : "A") + a.slice(front + 1, a.length - back - 1) + (a[a.length - back - 1] === "A" ? "B" : "A") + a.slice(a.length - back);
const looks = ([[4, 4], [8, 6], [3, 8], [10, 3], [4, 0]] as const).map(([f, b]) => {
  const other = near(friend, f, b);
  return { a: friend, b: other, alike: lookalike(other, [friend]) !== undefined };
});

writeFileSync(
  new URL("../vectors/witness.json", import.meta.url),
  `${JSON.stringify({ network: Networks.TESTNET, account, epoch: EPOCH, expires_at: `${EXPIRES}`, owner_seed: toHex(fill(65)), verifier_seed: toHex(fill(77)), addresses: { token, unknownToken, market, haven, friend, stranger, exchange, muxed }, messages: ([[0, 0], [1, 1], [0x5a, 63], [0xff, 0xffffffff]] as const).map(([d, flags]) => ({ digest: toHex(fill(d)), flags, message: toHex(witnessMessage(fill(d), flags)) })), agents, looks, requests: out }, null, 1)}\n`,
);
