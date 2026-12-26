import { QuantaError } from "@quantaswitch/sdk";
import type { Alert, Store } from "./types.ts";

export interface Retry {
  retries: number;
  retryDelayMs: number;
}

/** Runs one transaction, with retries, and records it or raises an alert. */
export async function act(
  store: Store,
  o: Retry,
  account: string,
  what: string,
  run: () => Promise<string>,
  detail?: string,
): Promise<boolean> {
  let error: unknown;
  for (let i = 0; i < o.retries; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, o.retryDelayMs * i));
    try {
      store.audit({ kind: what, account, tx: await run(), data: detail });
      return true;
    } catch (e) {
      error = e;
      // The contract said no. Asking again won't change that.
      if (e instanceof QuantaError && ["FreezeRateLimited", "Frozen", "NotHelper", "PolicyNotViolated", "NotFollowing", "NotATripwire", "SessionNotFound"].includes(e.code)) break;
    }
  }
  const day = Math.floor(Date.now() / 86_400_000);
  const why = error instanceof QuantaError && error.code === "FreezeRateLimited" ? "it may do so only once a week." : `${error}`;
  const alert: Alert = { key: `failed:${what}:${account}:${day}`, account, severity: "critical", text: `Could not ${what} ${account}: ${why}` };
  store.queueAlert(alert);
  return false;
}
