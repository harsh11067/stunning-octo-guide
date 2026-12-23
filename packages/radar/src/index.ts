import type { QuantaSwitch } from "@quantaswitch/sdk";
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { Horizon } from "./horizon.ts";
import { planMigration } from "./plan.ts";
import { decodeAddress, scan } from "./scan.ts";

export * from "./horizon.ts";
export * from "./plan.ts";
export * from "./scan.ts";

const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? `${x}` : x)));

export function radarApp(o: { horizon: Horizon; qs: QuantaSwitch; accountWasm: string }): Hono {
  const app = new Hono();
  app.use(cors());
  app.get("/healthz", (c) => c.text("ok"));
  app.get("/scan/:address", async (c) => {
    try {
      decodeAddress(c.req.param("address"));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
    return c.json(json(await scan(c.req.param("address"), o)));
  });
  app.get("/plan/:from/:to", async (c) => {
    try {
      return c.json(json(await planMigration(c.req.param("from"), c.req.param("to"), o)));
    } catch (e) {
      return c.json({ error: (e as Error).message }, 400);
    }
  });
  app.onError((e, c) => {
    console.error(e);
    return c.json({ error: "the network could not be reached" }, 502);
  });
  return app;
}
