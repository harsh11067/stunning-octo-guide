import { type AuthorizedCall, FeeAccount, OutcomeUnknown, QuantaError, type Submitter, invocation, transferArgs } from "@quantaswitch/sdk";
import { Address, Keypair, Networks, Operation, StrKey, rpc, xdr } from "@stellar/stellar-sdk";
import { describe, expect, it, vi } from "vitest";
import { Policy, sponsorApp } from "../src/index.ts";

const id = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n));
const [TOKEN, ACCOUNT, OTHER] = [id(1), id(2), id(3)];

function entry(who?: string): xdr.SorobanAuthorizationEntry {
  const rootInvocation = new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({ contractAddress: Address.fromString(TOKEN).toScAddress(), functionName: "transfer", args: [] }),
    ),
    subInvocations: [],
  });
  const credentials = who
    ? xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: Address.fromString(who).toScAddress(),
          nonce: 1n,
          signatureExpirationLedger: 9,
          signature: xdr.ScVal.scvVoid(),
        }),
      )
    : xdr.SorobanCredentials.sorobanCredentialsSourceAccount();
  return new xdr.SorobanAuthorizationEntry({ credentials, rootInvocation });
}
const call = (target = TOKEN, who: string | undefined = ACCOUNT): AuthorizedCall => ({
  func: invocation(target, "transfer", transferArgs(ACCOUNT, OTHER, 1n)),
  auth: [entry(who)],
});

function setup(o: { fee?: bigint; dailyBudget?: bigint; rpm?: number; submit?: Submitter["submit"] } = {}) {
  const clock = { now: 0 };
  const submit = vi.fn(o.submit ?? (async () => ({ hash: "aa", fee: o.fee ?? 10n, cpu: 1, bytes: 1 })));
  const app = sponsorApp({
    submitter: { address: Keypair.random().publicKey(), submit },
    policy: new Policy({
      allow: [TOKEN],
      isAccount: async (x) => x === ACCOUNT,
      dailyBudget: o.dailyBudget ?? 1_000n,
      maxFee: 700n,
      requestsPerMinute: o.rpm ?? 100,
      now: () => clock.now,
    }),
    passphrase: Networks.TESTNET,
    clientIp: (h) => h.get("x-test-ip") ?? "1.1.1.1",
  });
  const post = async (c: AuthorizedCall, ip = "1.1.1.1") => {
    const res = await app.request("/v1/submit", {
      method: "POST",
      headers: { "x-test-ip": ip },
      body: JSON.stringify({ func: c.func.toXdr("base64"), auth: c.auth.map((a) => a.toXdr("base64")) }),
    });
    const body = (await res.json()) as { hash?: string; error?: { code: string } };
    return { status: res.status, code: body.error?.code, hash: body.hash };
  };
  return { app, post, submit, clock };
}

describe("sponsor", () => {
  it("pays for allowed contracts and genuine accounts only", async () => {
    const { post, submit } = setup();
    expect((await post(call(TOKEN))).hash).toBe("aa");
    expect((await post(call(ACCOUNT))).status).toBe(200);
    expect(await post(call(OTHER))).toMatchObject({ status: 403, code: "NotSponsored" });
    expect(submit).toHaveBeenCalledTimes(2);
  });

  it("never lends its own authority", async () => {
    const { post, submit } = setup();
    const c = { func: call().func, auth: [entry(undefined)] };
    expect(await post(c)).toMatchObject({ status: 403, code: "NotSponsored" });
    expect(submit).not.toHaveBeenCalled();
  });

  it("only sponsors contract calls, not deployments", async () => {
    const { post } = setup();
    const op = Operation.uploadContractWasm({ wasm: new Uint8Array(8) }).body;
    if (op.type !== "invokeHostFunction") throw new Error("unreachable");
    expect((await post({ func: op.invokeHostFunctionOp.hostFunction, auth: [] })).status).toBe(403);
  });

  it("enforces a daily budget per account, whatever the IP, and resets it", async () => {
    const { post, clock } = setup({ fee: 600n });
    expect((await post(call(), "1")).status).toBe(200);
    expect((await post(call(), "2")).status).toBe(200);
    expect(await post(call(), "3")).toMatchObject({ status: 429, code: "BudgetExhausted" });
    clock.now += 86_400_000;
    expect((await post(call(), "3")).status).toBe(200);
  });

  it("budgets the IP too, so fresh accounts don't help", async () => {
    const { post } = setup({ fee: 1_000n });
    expect((await post(call(TOKEN, ACCOUNT))).status).toBe(200);
    expect(await post(call(TOKEN, OTHER))).toMatchObject({ status: 429, code: "BudgetExhausted" });
  });

  it("charges for transactions that land and fail, and frees what a refusal before sending held", async () => {
    let fail: Error = Object.assign(new QuantaError("NonceUsed", "x"), { fee: 500n });
    const { post, submit } = setup({ submit: () => Promise.reject(fail) });
    expect((await post(call())).status).toBe(422);
    fail = new QuantaError("AllowanceExceeded", "refused by the simulation");
    for (let i = 0; i < 5; i++) expect((await post(call())).status).toBe(422);
    fail = new OutcomeUnknown("did not land");
    expect((await post(call())).status).toBe(502);
    // 500 for the failure, and the full 700 for the one that vanished.
    expect(await post(call())).toMatchObject({ status: 429, code: "BudgetExhausted" });
    expect(submit).toHaveBeenCalledTimes(7);
  });

  it("many requests at once don't share one budget", async () => {
    const { post, submit } = setup({ submit: () => new Promise((r) => setTimeout(() => r({ hash: "aa", fee: 10n, cpu: 1, bytes: 1 }), 20)) });
    const all = await Promise.all(Array.from({ length: 6 }, () => post(call())));
    expect(all.filter((r) => r.status === 200)).toHaveLength(2);
    expect(submit).toHaveBeenCalledTimes(2);
    expect((await post(call())).status).toBe(200);
  });

  it("limits the request rate", async () => {
    const { post, clock } = setup({ rpm: 2 });
    await post(call());
    await post(call());
    expect(await post(call())).toMatchObject({ status: 429, code: "RateLimited" });
    clock.now += 60_000;
    expect((await post(call())).status).toBe(200);
  });

  it("passes contract errors on, and rejects junk and oversized bodies", async () => {
    const { post, app } = setup({ submit: async () => Promise.reject(new QuantaError("AllowanceExceeded", "x")) });
    expect(await post(call())).toMatchObject({ status: 422, code: "AllowanceExceeded" });
    const send = (body: string) => app.request("/v1/submit", { method: "POST", body });
    expect((await send("not json")).status).toBe(400);
    expect((await send('{"func":"AAAA","auth":[1]}')).status).toBe(400);
    expect((await send(`{"func":"${"A".repeat(200_001)}","auth":[]}`)).status).toBe(413);
  });
});

describe("strict fee account", () => {
  it("simulates signed entries in enforce mode and never sends when that fails", async () => {
    const server = new rpc.Server("http://localhost:1", { allowHttp: true });
    const key = Keypair.random();
    vi.spyOn(server, "getAccount").mockImplementation(async (a) => new (await import("@stellar/stellar-sdk")).Account(a, "1"));
    const simulate = vi
      .spyOn(server, "simulateTransaction")
      .mockResolvedValue({ error: "nope", events: [], id: "", latestLedger: 1, _parsed: true } as never);
    const send = vi.spyOn(server, "sendTransaction");
    const fee = new FeeAccount(server, Networks.TESTNET, key, { strict: true });
    await expect(fee.submit(call())).rejects.toThrow("nope");
    await expect(fee.submit({ func: call().func, auth: [] })).rejects.toThrow("nope");
    expect(simulate.mock.calls.map((c) => c[2])).toEqual(["enforce", "enforce"]);
    expect(send).not.toHaveBeenCalled();
  });
});
