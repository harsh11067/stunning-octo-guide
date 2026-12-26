import { Address, Contract, type rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { toHex } from "./bytes.ts";

export const PHASES = ["Classical", "Armed", "Hybrid", "PostQuantum"] as const;

export interface AccountState {
  id: string;
  /** Index into `PHASES`. */
  phase: number;
  /** Latched reason, or "None". A tripped canary that nobody synced isn't here. */
  lockdown: string;
  canaries: string[];
  /** Hash (hex) of the committed ML-DSA public key. */
  pqHash?: string;
  sunset?: number;
  allowances: { token: string; perPeriod: bigint; spent: bigint; windowStart: number }[];
  recovery?: { newPkHash: string; executeAfter: number };
  /** Ledger until which the instance stays live without a TTL extension. */
  liveUntil: number;
}

interface RawConfig {
  phase: number;
  pq: ["None"] | ["Key", { pk_hash: Uint8Array }];
  lockdown: [string, ...unknown[]];
  canaries: string[];
  classical_sunset?: number;
  allowances: { token: string; per_period: bigint; spent: bigint; window_start: number }[];
}

/** RPC accepts at most 200 keys per request. */
const BATCH = 200;

const persistent = (id: string, key: xdr.ScVal[]): xdr.LedgerKey =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: Address.fromString(id).toScAddress(),
      key: xdr.ScVal.scvVec(key),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
/** Where an account keeps its pending recovery, and each of its sessions. */
export const recoveryKey = (id: string): xdr.LedgerKey => persistent(id, [xdr.ScVal.scvSymbol("Recovery")]);
export const sessionKey = (id: string, n: number): xdr.LedgerKey => persistent(id, [xdr.ScVal.scvSymbol("Session"), xdr.ScVal.scvU32(n)]);

/** Reads accounts straight from ledger entries. Ids without a config are left out. */
export async function readAccounts(server: rpc.Server, ids: string[]): Promise<AccountState[]> {
  const keys = ids.flatMap((id) => [new Contract(id).getFootprint(), recoveryKey(id)]);
  const states = new Map<string, AccountState>();
  const recoveries = new Map<string, AccountState["recovery"]>();
  for (let i = 0; i < keys.length; i += BATCH) {
    const { entries } = await server.getLedgerEntries(...keys.slice(i, i + BATCH));
    for (const e of entries) {
      if (e.val.type !== "contractData") continue;
      const id = Address.fromScAddress(e.val.contractData.contract).toString();
      const v = e.val.contractData.val;
      if (v.type !== "scvContractInstance") {
        const r = scValToNative(v) as { new_pq: { pk_hash: Uint8Array }; execute_after: number };
        recoveries.set(id, { newPkHash: toHex(r.new_pq.pk_hash), executeAfter: r.execute_after });
        continue;
      }
      const slot = v.instance.storage?.find((s) => {
        const k = scValToNative(s.key) as unknown;
        return Array.isArray(k) && k[0] === "Config";
      });
      if (!slot) continue;
      const c = scValToNative(slot.val) as RawConfig;
      states.set(id, {
        id,
        phase: c.phase,
        lockdown: c.lockdown[0],
        canaries: c.canaries,
        pqHash: c.pq[0] === "Key" ? toHex(c.pq[1].pk_hash) : undefined,
        sunset: c.classical_sunset ?? undefined,
        allowances: c.allowances.map((a) => ({
          token: a.token,
          perPeriod: a.per_period,
          spent: a.spent,
          windowStart: a.window_start,
        })),
        liveUntil: e.liveUntilLedgerSeq ?? 0,
      });
    }
  }
  return [...states.values()].map((s) => ({ ...s, recovery: recoveries.get(s.id) }));
}

/** What a contract holds of a token, in the token's own storage. */
export const balanceKey = (token: string, holder: string): xdr.LedgerKey => persistent(token, [xdr.ScVal.scvSymbol("Balance"), Address.fromString(holder).toScVal()]);

/** Entries that a check may read besides the instance, by what they are about. */
export interface RescueEntries {
  /** Addresses the account may have paid before. */
  paid?: string[];
  /** The same for customers of an exchange. */
  numbers?: [address: string, number: bigint][];
  plans?: bigint[];
  mandates?: number[];
}

/** Where a v2 account keeps its queue, its pending changes, and what else is named. */
export function rescueKeys(id: string, { paid = [], numbers = [], plans = [], mandates = [] }: RescueEntries = {}): xdr.LedgerKey[] {
  const sym = xdr.ScVal.scvSymbol;
  const who = (a: string) => Address.fromString(a).toScVal();
  return [
    [sym("Queue")],
    [sym("Pending")],
    ...paid.map((a) => [sym("Paid"), who(a)]),
    ...numbers.map(([a, n]) => [sym("PaidId"), who(a), xdr.ScVal.scvU64(n)]),
    ...plans.map((n) => [sym("Plan"), xdr.ScVal.scvU64(n)]),
    ...mandates.map((n) => [sym("Mandate"), xdr.ScVal.scvU32(n)]),
  ].map((k) => persistent(id, k));
}

/** What the Lifeboat stores of one account: its plan, and a distress call if there is one. */
export const boatKeys = (lifeboat: string, owner: string): [plan: xdr.LedgerKey, distress: xdr.LedgerKey] => {
  const key = (k: string) => persistent(lifeboat, [xdr.ScVal.scvSymbol(k), Address.fromString(owner).toScVal()]);
  return [key("Boat"), key("Distress")];
};

/** The entry behind a CAP-85 tag: which code everyone who follows it runs. */
export const executableTagKey = (ref: xdr.ContractExecutableExternalRef): xdr.LedgerKey =>
  xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({ contract: ref.executableOwner, key: xdr.ScVal.scvExecutableTag(ref.tag), durability: xdr.ContractDataDurability.persistent }),
  );

/** The wasm hash a contract runs (hex), "asset" for a SAC, or `undefined`. */
export async function executableOf(server: rpc.Server, id: string): Promise<string | undefined> {
  const { entries } = await server.getLedgerEntries(new Contract(id).getFootprint());
  const data = entries[0]?.val;
  if (data?.type !== "contractData" || data.contractData.val.type !== "scvContractInstance") return undefined;
  const exe = data.contractData.val.instance.executable;
  switch (exe.type) {
    case "contractExecutableWasm":
      return toHex(exe.wasmHash.toBytes());
    case "contractExecutableExternalRef":
      return toHex(new Uint8Array(await server.getExternalRefWasmHash(exe.externalRef)));
    default:
      return "asset";
  }
}
