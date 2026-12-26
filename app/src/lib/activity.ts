/** What happens on testnet around our contracts, read from the RPC's own events. */
import { type AccountState, readAccounts, specs } from "@quantaswitch/sdk";
import { type rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { d, short, xlm } from "./config.ts";
import { reader, server } from "./net.ts";
import { PHASES } from "../story/copy.ts";

export interface Entry {
  key: string;
  at: Date;
  text: string;
  /** The account or canary it is about. */
  id: string;
  tx: string;
  /** A lockdown, a trip or a recovery. */
  alert: boolean;
}
export interface Activity {
  ledger: number;
  protocol: number;
  /** Accounts the factory has ever created. */
  created: number;
  /** Those created within the window, as they are now. */
  accounts: AccountState[];
  entries: Entry[];
  /** The RPC no longer has the oldest part of the window. */
  cut: boolean;
}

const symbol = (s: string) => xdr.ScVal.scvSymbol(s).toXdr("base64");
/** RPC looks through at most this many ledgers per request. */
const SPAN = 10_000;
/** The RPC drops its oldest ledger every five seconds, so asking for exactly that one often fails. */
const MARGIN = 60;

const NAMES: Record<string, (v: unknown) => string> = {
  account_created: () => "Account created",
  armed: () => "Armed with an ML-DSA key",
  phase: (v) => (([a, b]) => `${PHASES[a as number]?.name} to ${PHASES[b as number]?.name}`)(v as unknown[]),
  lockdown: (v) => `Locked down: ${LOCKS[String((v as unknown[])[0])] ?? "Ed25519 refused"}`,
  lockdown_lifted: () => "Lockdown lifted",
  pq_rotated: () => "ML-DSA key replaced",
  recovery_initiated: () => "Guardians started a recovery",
  recovery_vetoed: () => "Recovery vetoed",
  recovery_executed: () => "Recovery finished, new key in place",
  session_added: () => "Session key added",
  session_revoked: () => "Session key revoked",
  breakglass_used: () => "Recovery sheet used",
  allowance_spent: (v) => `Ed25519 spent ${xlm((v as [string, bigint])[1])} XLM of its allowance`,
  tripped: () => "Canary tripped",
  funded: (v) => `Bounty raised by ${xlm((v as [string, bigint])[1])} XLM`,
  born: () => "Account born with an ML-DSA key",
  spent: (v) => `Paid ${amount((v as unknown[])[0], (v as unknown[])[1])} from the instant budget`,
  queued: (v) => `${amount((v as unknown[])[1], (v as unknown[])[3])} waiting in the queue`,
  queue_executed: (v) => ((v as unknown[])[1] ? "Queued payment let go early by guardians" : "Queued payment went out"),
  cancelled: () => "Queued payment or change called off",
  pending: () => "A change was announced",
  changed: () => "Settings changed",
  swept: (v) => ((v as unknown[])[3] ? `${amount((v as unknown[])[0], (v as unknown[])[2])} moved to the haven` : "A token refused to move to the haven"),
  epoch: () => "Every earlier signature voided",
  frozen: () => "Frozen: money can only go to the haven",
  unfrozen: () => "Unfrozen",
  contested: () => "Contested: money can only go to the haven",
  code: (v) => ((v as unknown[])[1] === undefined || (v as unknown[])[1] === null ? "Chose which code to run" : `Refused release ${(v as unknown[])[1]} and stayed where it was`),
  owner_key: () => "ML-DSA key replaced",
  paid: (v) => `Bounty of ${xlm((v as [string, bigint])[1])} XLM paid`,
};
/** Other tokens have other decimals, so only lumens get a number. */
const amount = (token: unknown, n: unknown) => (token === d.native_token ? `${xlm(n as bigint)} XLM` : "A token");
const LOCKS: Record<string, string> = { CanaryTripped: "a canary tripped", Sunset: "the sunset date passed", OwnerPanic: "the owner pressed panic", GuardianPanic: "the guardians pressed panic" };
const ALERT = new Set(["lockdown", "tripped", "recovery_initiated", "frozen", "contested", "queued"]);
/** Topics of the two factories and their accounts. */
const FACTORIES = new Set(["factory", "factory2"]);

export async function activity(ledgers: number): Promise<Activity> {
  const [health, latest, count] = await Promise.all([
    server.getHealth(),
    server.getLatestLedger(),
    reader.read(d.factory, "count", specs.factory.funcArgsToScVals("count", {})),
  ]);
  const oldest = health.oldestLedger ?? 0;
  const from = Math.max(latest.sequence - ledgers, oldest + MARGIN);
  const filters: rpc.Api.EventFilter[] = [
    { type: "contract", contractIds: [d.factory], topics: [[symbol("factory"), symbol("account_created")]] },
    { type: "contract", contractIds: [d.v2.factory], topics: [[symbol("factory2"), symbol("account_created")]] },
    { type: "contract", contractIds: [d.canary_ed25519, d.canary_p256], topics: [[symbol("canary"), "*"]] },
    { type: "contract", topics: [[symbol("qs"), "*"], [symbol("qs2"), "*"]] },
  ];
  const starts: number[] = [];
  for (let s = from; s <= latest.sequence; s += SPAN) starts.push(s);
  const pages: rpc.Api.EventResponse[][] = [];
  for (let i = 0; i < starts.length; i += 4) {
    const batch = starts.slice(i, i + 4).map(async (startLedger) => {
      const endLedger = Math.min(startLedger + SPAN, latest.sequence + 1);
      return (await server.getEvents({ filters, startLedger, endLedger, limit: 1_000 })).events;
    });
    pages.push(...(await Promise.all(batch)));
  }
  const events = pages.flat();
  const kind = (e: rpc.Api.EventResponse) => e.topic.map((t) => String(scValToNative(t))) as [string, string];
  const ids = events.filter((e) => kind(e)[0] === "factory").map((e) => (scValToNative(e.value) as string[])[0]!);
  const second = events.filter((e) => kind(e)[0] === "factory2").map((e) => (scValToNative(e.value) as string[])[0]!);
  // Any contract could publish events that look like ours. Only accounts that
  // our factory created are believed.
  const known = new Set<string>([...ids, ...second, d.factory, d.v2.factory, d.canary_ed25519, d.canary_p256]);
  const entries = events
    .filter((e) => known.has(String(e.contractId)))
    .map((e): Entry => {
      const [ns, name] = kind(e);
      const v = scValToNative(e.value) as unknown;
      return {
        key: e.id,
        at: new Date(e.ledgerClosedAt),
        text: NAMES[name]?.(v) ?? name,
        id: FACTORIES.has(ns) ? (v as string[])[0]! : String(e.contractId),
        tx: e.txHash,
        alert: ALERT.has(name),
      };
    })
    .sort((a, b) => b.at.getTime() - a.at.getTime() || (a.key < b.key ? 1 : -1));
  return {
    ledger: latest.sequence,
    protocol: Number(latest.protocolVersion),
    created: Number(scValToNative(count)),
    accounts: await readAccounts(server, ids),
    entries,
    cut: latest.sequence - ledgers < from,
  };
}
export const nameOf = (id: string): string => (id === d.canary_ed25519 ? "Ed25519 canary" : id === d.canary_p256 ? "P-256 canary" : short(id));
