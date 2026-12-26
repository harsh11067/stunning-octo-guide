import { type AuthorizedCall, OutcomeUnknown, QuantaError, type Submitter } from "@quantaswitch/sdk";
import { xdr } from "@stellar/stellar-sdk";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { type Policy, Refused } from "./policy.ts";

export * from "./policy.ts";

function decode(body: unknown): AuthorizedCall {
  const { func, auth } = (body ?? {}) as { func?: unknown; auth?: unknown };
  if (typeof func !== "string" || !Array.isArray(auth) || auth.length > 10 || !auth.every((a) => typeof a === "string"))
    throw new Refused(400, "BadRequest", "expected { func: base64, auth: base64[] } with at most 10 entries");
  try {
    return {
      func: xdr.HostFunction.fromXdr(func, "base64"),
      auth: auth.map((a) => xdr.SorobanAuthorizationEntry.fromXdr(a, "base64")),
    };
  } catch {
    throw new Refused(400, "BadRequest", "func or auth is not valid XDR");
  }
}

/** `submitter` must be a strict `FeeAccount`; see `FeeAccountOptions.strict`. */
export function sponsorApp(o: {
  submitter: Submitter;
  policy: Policy;
  passphrase: string;
  clientIp: (headers: Headers, env: unknown) => string;
}): Hono {
  const app = new Hono();
  app.use(cors());
  app.get("/healthz", (c) => c.text("ok"));
  app.get("/v1/info", (c) => c.json({ address: o.submitter.address, passphrase: o.passphrase }));
  app.post("/v1/submit", bodyLimit({ maxSize: 200_000 }), async (c) => {
    try {
      const ip = o.clientIp(c.req.raw.headers, c.env);
      o.policy.rateLimit(ip);
      const call = decode(await c.req.json().catch(() => undefined));
      const settle = await o.policy.admit(call, ip);
      const r = await o.submitter.submit(call).catch((e: unknown) => {
        // Nobody else pays for a transaction that lands and then fails. If its
        // end is unknown, the worst is assumed.
        if (!(e instanceof OutcomeUnknown)) settle((e instanceof QuantaError && e.fee) || 0n);
        throw e;
      });
      settle(r.fee);
      return c.json({ ...r, fee: `${r.fee}`, value: r.value?.toXdr("base64") });
    } catch (e) {
      if (e instanceof Refused) return c.json({ error: { code: e.code, message: e.message } }, e.status);
      if (e instanceof QuantaError) return c.json({ error: { code: e.code, message: e.detail } }, 422);
      console.error(e);
      return c.json({ error: { code: "Unavailable", message: "the network could not be reached" } }, 502);
    }
  });
  return app;
}
