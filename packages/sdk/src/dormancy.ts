/**
 * Dormancy plans for ordinary `G…` accounts (CAP-21). A transaction signed
 * today that moves everything to another account, but is only valid once the
 * account has been silent for months. Any transaction by the owner voids it.
 *
 * It helps heirs and people who lose their keys. It is no help against a thief:
 * whoever has the secret key doesn't need the plan.
 *
 * Only transactions that the account sends itself end the silence. Receiving
 * money doesn't, and neither does approving a contract call whose transaction
 * comes from another account, such as a fee sponsor.
 */
import { Account, Asset, BASE_FEE, Operation, StrKey, type Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { QuantaError } from "./errors.ts";

export const DAY_SECONDS = 86_400;
/** Lumens per ledger entry an account must keep. */
const RESERVE = 5_000_000n;

export interface DormancyBalance {
  /** `undefined` for lumens. */
  asset?: { code: string; issuer: string };
  amount: string;
  /** Promised to open offers, so it can't be moved. */
  selling?: string;
}
export interface DormancyAccount {
  id: string;
  sequence: string;
  /**
   * When the account last used a sequence number, in Unix seconds. The network
   * takes an account that never did for one that has been silent forever.
   */
  lastActive?: number;
  subentries: number;
  sponsoring?: number;
  sponsored?: number;
  balances: DormancyBalance[];
}
export interface DormancyPlan {
  tx: Transaction;
  days: number;
  to: string;
  moves: { asset: string; amount: string }[];
  /** Assets that `to` must hold a trustline for, or nothing moves at all. */
  needs: string[];
  /** What the plan leaves behind, in plain words. */
  leaves: string[];
}

const units = (s: string): bigint => {
  const [whole = "0", part = ""] = s.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(part.padEnd(7, "0"));
};
const text = (n: bigint): string => `${n / 10_000_000n}.${(n % 10_000_000n).toString().padStart(7, "0")}`;

/**
 * Builds the plan. The owner signs it and gives it to `to`, or anyone: it can
 * only do what it says. Amounts are fixed when signing, so money that arrives
 * later stays behind, and so does the reserve.
 */
export function dormancyPlan(account: DormancyAccount, days: number, to: string, passphrase: string): DormancyPlan {
  if (!StrKey.isValidEd25519PublicKey(to)) throw new QuantaError("BadDestination", "a dormancy plan pays to an ordinary G… address");
  if (to === account.id) throw new QuantaError("BadDestination", "the plan must pay to another account");
  if (!Number.isFinite(days) || days <= 0) throw new QuantaError("BadPeriod", "the period must be positive");

  if (!account.lastActive)
    throw new QuantaError("NeverActive", "this account has never sent a transaction, so the plan would work at once. Send any transaction first.");

  const free = (b: DormancyBalance) => units(b.amount) - units(b.selling ?? "0");
  const assets = account.balances.filter((b) => b.asset && free(b) > 0n);
  const fee = BigInt(BASE_FEE) * 100n; // room for busy ledgers, a year from now
  const entries = BigInt(2 + account.subentries + (account.sponsoring ?? 0) - (account.sponsored ?? 0));
  const reserve = entries * RESERVE;
  const native = account.balances.find((b) => !b.asset);
  const lumens = native ? free(native) - reserve - fee * BigInt(assets.length + 1) : 0n;

  const moves = assets.map((b) => ({ asset: new Asset(b.asset!.code, b.asset!.issuer), amount: text(free(b)) }));
  if (lumens > 0n) moves.push({ asset: Asset.native(), amount: text(lumens) });
  if (moves.length === 0) throw new QuantaError("NothingToMove", "this account holds nothing above its reserve");
  if (moves.length > 100) throw new QuantaError("TooMany", "a transaction moves at most 100 assets");

  const builder = new TransactionBuilder(new Account(account.id, account.sequence), { fee: `${fee}`, networkPassphrase: passphrase })
    // Together with the fixed sequence number this is the whole trick: any
    // transaction by the owner changes the number, and the plan never fits again.
    .setMinAccountSequenceAge(BigInt(Math.round(days * DAY_SECONDS)))
    .setTimeout(0);
  for (const m of moves) builder.addOperation(Operation.payment({ destination: to, asset: m.asset, amount: m.amount }));

  const leaves = [`${text(reserve)} XLM of reserve`, "anything that arrives after you sign"];
  if (account.balances.some((b) => units(b.selling ?? "0") > 0n)) leaves.push("what is promised to open offers");
  return {
    tx: builder.build(),
    days,
    to,
    moves: moves.map((m) => ({ asset: m.asset.isNative() ? "XLM" : m.asset.getCode(), amount: m.amount })),
    needs: assets.map((b) => `${b.asset!.code}:${b.asset!.issuer}`),
    leaves,
  };
}

interface HorizonAccount {
  account_id: string;
  sequence: string;
  sequence_time?: string;
  subentry_count: number;
  num_sponsoring: number;
  num_sponsored: number;
  balances: { asset_type: string; asset_code?: string; asset_issuer?: string; balance: string; selling_liabilities?: string }[];
}

/** Reads what a plan needs to know. `undefined` if there is no such account. */
export async function readDormancyAccount(horizon: string, id: string): Promise<DormancyAccount | undefined> {
  const res = await fetch(`${horizon}/accounts/${id}`, { signal: AbortSignal.timeout(20_000) });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`Horizon answered ${res.status}`);
  const a = (await res.json()) as HorizonAccount;
  return {
    id: a.account_id,
    sequence: a.sequence,
    lastActive: a.sequence_time ? Number(a.sequence_time) : undefined,
    subentries: a.subentry_count,
    sponsoring: a.num_sponsoring,
    sponsored: a.num_sponsored,
    balances: a.balances
      // Shares of a liquidity pool can't be paid to anyone.
      .filter((b) => b.asset_type !== "liquidity_pool_shares")
      .map((b) => ({ asset: b.asset_code ? { code: b.asset_code, issuer: b.asset_issuer! } : undefined, amount: b.balance, selling: b.selling_liabilities })),
  };
}
