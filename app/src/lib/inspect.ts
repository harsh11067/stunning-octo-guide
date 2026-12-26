/** Reads a v2 account the way a stranger can: straight from the chain. */
import { type QueuedPayment, RescueAccount, type RescueConfig, type Stage, executableOf, reached } from "@quantaswitch/sdk";
import { StrKey } from "@stellar/stellar-sdk";
import proof from "../../../proof.json";
import { d } from "./config.ts";
import { reader, server } from "./net.ts";

/** The vault that the last demo robbed and rescued. */
export const EXAMPLE = proof.v2.contracts.example_vault;
/** Only code we know: any contract could claim to be a protected account. */
const KNOWN = new Set([d.v2.wasm.account, d.v2.wasm.account_2_0]);

export interface Inspection {
  id: string;
  stage: Stage;
  config: RescueConfig;
  version: string;
  queue: { item: QueuedPayment; left: number }[];
  frozen: boolean;
  contested: boolean;
  /** What could leave this second without anybody being able to stop it. */
  atOnce: bigint;
}

export async function inspect(id: string): Promise<Inspection> {
  if (!StrKey.isValidContract(id)) throw new Error("That isn't a contract address. It should start with C.");
  const wasm = await executableOf(server, id);
  if (!wasm) throw new Error("No contract has this address on Testnet.");
  if (!KNOWN.has(wasm)) throw new Error(wasm === d.v2.wasm.drill_evil ? "This account runs the bad release of our drill." : "This isn't an account of the second version.");
  const a = new RescueAccount(reader, id);
  const [stage, config, queue, risk, code, latest] = await Promise.all([a.stage(), a.config(), a.queue(), a.atRiskNow(), a.code(), server.getLatestLedger()]);
  const now = { secs: BigInt(latest.closeTime), ledger: latest.sequence };
  return {
    id,
    stage,
    config,
    version: code.version,
    queue: queue.map((item) => ({ item, left: Number(item.ready.secs - now.secs) })),
    frozen: !reached(config.freeze.until, now),
    contested: !reached(config.contested_until, now),
    atOnce: risk.find((r) => r.token === d.native_token)?.per_day ?? 0n,
  };
}
